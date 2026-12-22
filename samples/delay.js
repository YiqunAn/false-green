export function retryDelay(attempt, baseDelay, delayCap) {
  return Math.min(attempt * baseDelay, delayCap);
}
