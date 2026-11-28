import { execFileSync } from 'node:child_process';

const image = 'taskflow:current';
const previousImage = 'taskflow:previous';
const healthUrl = process.env.DEPLOY_HEALTH_URL || 'http://localhost:3000/api/health';
const healthTimeoutMs = Number(process.env.DEPLOY_HEALTH_TIMEOUT_MS || 120000);

function docker(args, options = {}) {
  return execFileSync('docker', args, { stdio: 'inherit', ...options });
}

function imageExists(tag) {
  try {
    execFileSync('docker', ['image', 'inspect', tag], { stdio: 'ignore' });
    return true;
  } catch (error) {
    return false;
  }
}

async function waitForHealth() {
  const deadline = Date.now() + healthTimeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(healthUrl, { signal: AbortSignal.timeout(3000) });
      if (response.ok) {
        return true;
      }
    } catch (error) {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      continue;
    }
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  return false;
}

let savedPrevious = false;

async function rollbackAfterFailure() {
  if (!savedPrevious || !imageExists(previousImage)) {
    return false;
  }
  try {
    docker(['image', 'tag', previousImage, image]);
    docker(['compose', 'up', '-d', '--no-deps', 'app']);
    const restored = await waitForHealth();
    if (restored) {
      console.error('Deployment failed. The previous image was restored and passed the health check.');
      return true;
    }
    console.error('The previous image was started, but its health check did not pass.');
  } catch (rollbackError) {
    console.error(`Automatic rollback failed: ${rollbackError.message}`);
  }
  return false;
}

try {
  if (imageExists(image)) {
    docker(['image', 'tag', image, previousImage]);
    savedPrevious = true;
  }
  docker(['compose', 'build', 'app']);
  docker(['compose', 'up', '-d', '--no-deps', 'app']);
  if (await waitForHealth()) {
    console.log('TaskFlow deployment completed: health check passed.');
    process.exit(0);
  }
  await rollbackAfterFailure();
  process.exit(1);
} catch (error) {
  console.error(`Deployment failed: ${error.message}`);
  await rollbackAfterFailure();
  process.exit(1);
}
