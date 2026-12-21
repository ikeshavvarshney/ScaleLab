# Algorithms

## Stable scheduling

The binary min-heap orders events by virtual time, then priority, then insertion sequence. A push or pop is logarithmic in the number of scheduled events. At equal time, faults apply first, deadlines expire next, then transfer and service events run in insertion order. Autoscaling samples after completions and before arrivals.

Processing an event can schedule another event at the current time, such as a zero-latency link traversal. A closed cycle is invalid at the schema boundary, and the event and request budgets bound forward execution. Obsolete timeout and completion events are ignored once their request is no longer eligible. A background completion also carries an attempt number so an interrupted attempt cannot complete twice.

## Reproducible workload

Seeds and coordinate hashes generate random samples without a shared global random cursor. A generator’s request number fixes its read/write and key draws. A link sample also includes link identity and hop number. Altering the route does not shift request generation. Wall-clock speed only affects batching and display.

## Time travel

A checkpoint records the validated scenario, virtual time, event count, and execution state. Restoration replays the exact event prefix, which distinguishes different positions within a single timestamp. Seeking reconstructs the state and applies every event through the target timestamp. A worker generation token cancels stale seeks. Recent events and traces use bounded retention. Seeking can recover older observations by reconstructing an earlier prefix.

## Comparison and minimization

The comparison copies baseline traffic definitions and generator order, seed, duration, event budget, and fault schedule into the candidate. Preserving generator order keeps simultaneous arrivals in the same order. Both inputs must have the same traffic generator IDs. Missing or incompatible fault targets require separate, explicit replacements that support every action on the original target. The mapping changes only candidate target IDs and preserves fault order, times, and values. Candidate route-specific loss and jitter follow the identities of its actual links.

The optional five-seed comparison uses the baseline seed and its next four unsigned 32-bit values. Each seed runs both architectures. The table marks partial pairs, and the failure delta range uses complete pairs. To compare a request, both runs replay the same seed and traffic generator ordinal. Each replay keeps the selected request even if the ordinary trace window has discarded it. A versioned export stores both input architectures, the mapping, the seed list, and the recorded per-seed outcomes. `pnpm cli compare` recomputes those outcomes and identifies any mismatched or partial pair.

Minimization removes chunks of the fault list and reruns the scenario after each attempt. A complete run must retain the requested failure kind and any selected terminal component or link, client request ID, and ordered transfer path. The search returns a matching trace and stops when it verifies a one-removal local minimum or reaches 32 runs. Open reduction from a failed client trace to carry its location, request ID, and route into the search.
