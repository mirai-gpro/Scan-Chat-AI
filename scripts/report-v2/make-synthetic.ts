import { writeSyntheticSnapshot, SYN_UID } from './synthetic';
const dir = process.argv[2];
if (!dir) { console.error('usage: make-synthetic <dir>'); process.exit(1); }
console.log(writeSyntheticSnapshot(dir), SYN_UID);
