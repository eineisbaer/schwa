// What Apple's frameworks know about a recording: which words are names, and
// which sounds are heard. Both stay on this Mac. Answers are JSON.

import AVFoundation
import AppKit
import Foundation
import NaturalLanguage
import SoundAnalysis

private func json(_ value: Any) -> UnsafeMutablePointer<CChar>? {
    guard let data = try? JSONSerialization.data(withJSONObject: value),
        let string = String(data: data, encoding: .utf8)
    else { return nil }
    return strdup(string)
}

/// Where `range` stands in `text`, in bytes of UTF-8.
private func place(_ range: Range<String.Index>, in text: String) -> [String: Any] {
    let from = text.utf8.distance(from: text.startIndex, to: range.lowerBound)
    return ["from": from, "to": from + text.utf8.distance(from: range.lowerBound, to: range.upperBound)]
}

/// The names of people, places and organisations in `text`, and for German the
/// capitalised words no dictionary knows. `language` may be empty.
@_cdecl("review_names")
public func reviewNames(
    _ text: UnsafePointer<CChar>, _ language: UnsafePointer<CChar>
) -> UnsafeMutablePointer<CChar>? {
    let text = String(cString: text)
    var language = String(cString: language)
    if language.isEmpty {
        language = NLLanguageRecognizer.dominantLanguage(for: text)?.rawValue ?? ""
    }

    let whole = text.startIndex..<text.endIndex
    let tagger = NLTagger(tagSchemes: [.nameType])
    tagger.string = text
    if !language.isEmpty {
        tagger.setLanguage(NLLanguage(rawValue: language), range: whole)
    }
    var found: [[String: Any]] = []
    let names: Set<NLTag> = [.personalName, .placeName, .organizationName]
    tagger.enumerateTags(
        in: whole, unit: .word, scheme: .nameType,
        options: [.omitWhitespace, .omitPunctuation, .joinNames]
    ) { tag, range in
        if let tag, names.contains(tag) {
            found.append(place(range, in: text))
        }
        return true
    }

    if language == "de" {
        let checker = NSSpellChecker.shared
        var known: [String: Bool] = [:]
        text.enumerateSubstrings(in: whole, options: .byWords) { word, range, _, _ in
            guard let word, word.count > 2, word.first?.isUppercase == true else { return }
            let isKnown: Bool
            if let answer = known[word] {
                isKnown = answer
            } else {
                isKnown =
                    checker.checkSpelling(
                        of: word, startingAt: 0, language: "de", wrap: false,
                        inSpellDocumentWithTag: 0, wordCount: nil
                    ).location == NSNotFound
                known[word] = isKnown
            }
            if !isKnown {
                found.append(place(range, in: text))
            }
        }
    }
    return json(found)
}

private final class Listener: NSObject, SNResultsObserving {
    let wanted: [String]
    var heard: [[String: Any]] = []
    var failed = false

    init(wanted: [String]) {
        self.wanted = wanted
    }

    func request(_ request: SNRequest, didProduce result: SNResult) {
        guard #available(macOS 12.0, *), let result = result as? SNClassificationResult else {
            return
        }
        for label in wanted {
            guard let classification = result.classification(forIdentifier: label),
                classification.confidence >= 0.3
            else { continue }
            heard.append([
                "start_ms": Int(result.timeRange.start.seconds * 1000),
                "end_ms": Int(result.timeRange.end.seconds * 1000),
                "label": label,
                "confidence": classification.confidence,
            ])
        }
    }

    func request(_ request: SNRequest, didFailWithError error: Error) {
        failed = true
    }
}

/// How sure the classifier is of each of `labels` (separated by commas), window
/// by window, over 16 kHz mono sound.
@_cdecl("review_sounds")
public func reviewSounds(
    _ samples: UnsafePointer<Float>, _ count: Int32, _ labels: UnsafePointer<CChar>
) -> UnsafeMutablePointer<CChar>? {
    guard #available(macOS 12.0, *) else { return nil }
    let listener = Listener(
        wanted: String(cString: labels).split(separator: ",").map(String.init))
    guard
        let format = AVAudioFormat(standardFormatWithSampleRate: 16000, channels: 1),
        let request = try? SNClassifySoundRequest(classifierIdentifier: .version1)
    else { return nil }
    // Short enough to say where a laugh was.
    request.windowDuration = CMTime(seconds: 1.5, preferredTimescale: 16000)
    request.overlapFactor = 0.5
    let analyzer = SNAudioStreamAnalyzer(format: format)
    do {
        try analyzer.add(request, withObserver: listener)
    } catch {
        return nil
    }

    let total = Int(count)
    var at = 0
    while at < total {
        let length = min(16000, total - at)
        guard
            let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(length)),
            let channel = buffer.floatChannelData?[0]
        else { return nil }
        channel.update(from: samples + at, count: length)
        buffer.frameLength = AVAudioFrameCount(length)
        analyzer.analyze(buffer, atAudioFramePosition: AVAudioFramePosition(at))
        at += length
    }
    analyzer.completeAnalysis()
    return listener.failed ? nil : json(listener.heard)
}

@_cdecl("review_free")
public func reviewFree(_ answer: UnsafeMutablePointer<CChar>?) {
    free(answer)
}
