import fs from 'node:fs';
import path from 'node:path';
import QRCode from 'qrcode';

const directory = process.env.GHOST_ANDROID_STATE;
let state;
let revision = 0;

export function publishAndroid(status, extra = {}) {
  if (!directory) return;
  state = { ...state, status, qr: '', code: '', error: '', ...extra };
  const file = path.join(directory, 'status.json');
  fs.writeFileSync(file + '.tmp', JSON.stringify(state), { mode: 0o600 });
  fs.renameSync(file + '.tmp', file);
  revision++;
}

export async function publishQr(value) {
  if (!directory) return;
  const generation = ++revision;
  const image = await QRCode.toDataURL(value, { width: 360, margin: 4, errorCorrectionLevel: 'M' });
  if (generation === revision) publishAndroid('qr', { qr: image.split(',')[1] });
}
