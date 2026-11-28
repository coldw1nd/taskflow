import { execFileSync } from 'node:child_process';

const previousImage = 'taskflow:previous';

try {
  execFileSync('docker', ['image', 'inspect', previousImage], { stdio: 'ignore' });
} catch (error) {
  console.error('Previous image taskflow:previous was not found. Deploy a new version before attempting rollback.');
  process.exit(1);
}

execFileSync('docker', ['image', 'tag', previousImage, 'taskflow:current'], { stdio: 'inherit' });
execFileSync('docker', ['compose', 'up', '-d', '--no-deps', 'app'], { stdio: 'inherit' });
console.log('Previous TaskFlow image has been started. Check http://localhost:3000/api/health.');
