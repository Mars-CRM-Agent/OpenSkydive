// Plays one clip on a named output device of this Mac: the far end of a user speaker on another Mac (host-mac.js,
// ECHO_USER_SPEAKER="<ssh host>:<device>"), so a Mac with one speaker can still have the user talk from elsewhere.
//   node play.js <wav> <device name> [gain dB]
import "../../src/test-mac-only.js";
import { outputIndex, play } from "./host-mac.js";

const [file, device, gain = "0"] = process.argv.slice(2);
await play(file, outputIndex(device), Number(gain));
