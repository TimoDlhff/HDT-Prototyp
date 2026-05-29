import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

if (existsSync('ios')) {
  console.log('Capacitor iOS platform already exists.');
  process.exit(0);
}

console.log('Adding Capacitor iOS platform...');

const result = spawnSync('npx', ['cap', 'add', 'ios'], {
  stdio: 'inherit',
});

if (result.error) {
  console.error(result.error.message);
  process.exit(1);
}

process.exit(result.status ?? 1);
