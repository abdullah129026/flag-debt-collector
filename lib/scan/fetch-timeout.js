// A fetch with a timeout that fires even when the fetch itself does not
// hold the event loop. AbortSignal.timeout does not hold it on Node 20:
// when the fetch hangs, nothing is pending and the runner (or a tick)
// moves on before the timeout fires. A ref'd setTimeout does hold it.
export function fetchWithTimeout(fetchImpl, url, opts = {}, ms = 3000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  return fetchImpl(url, { ...opts, signal: controller.signal }).finally(() => clearTimeout(timer));
}
