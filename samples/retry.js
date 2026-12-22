export function retryEligible(attempt, retryLimit) {
  return attempt > 0 && attempt <= retryLimit;
}
