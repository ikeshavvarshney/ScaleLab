# Edge cases

| Case                                                                                  | Behavior                                                                                                |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Malformed or huge JSON                                                                | Reject with a parse error or byte-limit message before running                                          |
| Missing sources, duplicate IDs or edges, disconnected components, cycles              | Reject at graph validation, with context for the invalid field                                          |
| Unknown component or fault type, non-finite numbers, negative settings, zero capacity | Reject at the schema boundary                                                                           |
| Request deadline and completion at the same time                                      | Deadline wins                                                                                           |
| Node fails with active or queued requests                                             | Those requests fail immediately. Recovery starts without the old queue                                  |
| Link partitions with transfers in flight                                              | Those transfers fail immediately and new sends fail until restoration                                   |
| Capacity decreases below existing work                                                | Existing work finishes and subsequent starts wait for capacity                                          |
| Cache read at exact TTL boundary                                                      | Miss. An expired key provides no result                                                                 |
| Primary write while an old miss is still in flight                                    | Versions prevent that miss from repopulating an invalidated cache key                                   |
| Background worker crashes while processing                                            | Active jobs retry or fail. Old completion events cannot finish newer attempts                           |
| Replica receives a write directly                                                     | Fails with a read-only result                                                                           |
| Replica recovers before an old update was due                                         | Old delivery is ignored. The latest update waits the full delay after recovery                          |
| Run ends before all work settles                                                      | Pending work stays pending                                                                              |
| No successes                                                                          | Latency is unmeasured in the browser and P95 assertions fail. Raw metrics retain zero for compatibility |
| No arrivals or cache lookups                                                          | Affected rates return zero. A nonzero delta over a zero baseline has no percentage                      |
| IndexedDB unavailable                                                                 | The workspace remains usable and offers JSON export for backup                                          |
