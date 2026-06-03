let remainingQueries = 0;
let initialBudget = 0;

export function resetSerpBudget(
  limit = Number(process.env.DISCOVERY_MAX_QUERIES_PER_RUN || process.env.SERPAPI_MAX_QUERIES_PER_RUN || 40)
) {
  initialBudget = Math.max(0, Math.floor(limit));
  remainingQueries = initialBudget;
}

export function serpBudgetRemaining() {
  return remainingQueries;
}

export function serpBudgetInitial() {
  return initialBudget;
}

export function consumeSerpQuery() {
  if (remainingQueries <= 0) return false;
  remainingQueries -= 1;
  return true;
}

export function serpBudgetExhausted() {
  return remainingQueries <= 0;
}
