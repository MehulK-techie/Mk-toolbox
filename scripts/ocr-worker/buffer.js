// The worker's gunzip and BMP code expect Node's Buffer, which browsers lack:
// without it, reading text stops at "loading language traineddata".
import { Buffer } from 'buffer/';

self.Buffer = Buffer;
