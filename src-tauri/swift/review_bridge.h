#ifndef review_bridge_h
#define review_bridge_h

// See review.swift. Answers are JSON to be freed with review_free, or NULL.
char* review_names(const char* text, const char* language);
char* review_sounds(const float* samples, int count, const char* labels);
void review_free(char* answer);

#endif /* review_bridge_h */
