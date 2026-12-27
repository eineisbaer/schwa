import { DropTarget } from "./DropTarget";
import { StartPanel } from "./StartPanel";

/** What lies over the window: a place to drop files, and what to do with them. */
export const AddLayer = ({ onStarted }: { onStarted: () => void }) => (
  <>
    <DropTarget onDropped={onStarted} />
    <StartPanel onStarted={onStarted} />
  </>
);
