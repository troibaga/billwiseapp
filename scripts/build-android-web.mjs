import { cp } from 'node:fs/promises';
import { resolve } from 'node:path';
import { build } from 'vite';

// The download is for website visitors. Never bundle an older APK inside the new APK.
await build({ mode: 'production', build: { outDir: 'dist-android', copyPublicDir: false } });
await cp('public', 'dist-android', {
  recursive: true,
  filter: file => resolve(file) !== resolve('public/downloads'),
});
