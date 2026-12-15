# Bank desk performance

The desk used to replace the ledger, filters and comparison twice per refresh. The [updated desk](../public/bank/app.js) keeps those elements on screen and updates the proposal, status and receipt. A comparison in progress remains valid only while both ordered case handles and input digests match. Analysts can open source rows during the refresh.

The server now sends [a compact status response](../src/bank/routes.js) after checking the original packet, report and history. It rechecks the register after waiting for TrueForge. Every read still verifies the stored evidence. The desk falls back to the full view only when the status route returns HTTP 404. Both routes retain `Cache-Control: no-store`.

## Browser measurements

The table compares [06002f7](https://github.com/rizamohamedt/nori/commit/06002f719ee96ba2acc2beae0b9d027c024f38a1) and [fb5bf98](https://github.com/rizamohamedt/nori/commit/fb5bf98211b37c9d144d834c9293e38eaa15a613) on the same machine. Each cell shows the median and 90th percentile over 25 measurements in headless Chrome 159 at 1280 × 960. All inputs were synthetic.

| Task | Before, ms | After, ms |
| --- | ---: | ---: |
| Refresh a four-credit case | 3.9 / 4.4 | 1.3 / 1.5 |
| Refresh a 100-credit case | 33.3 / 34.5 | 1.8 / 1.9 |
| Open both inputs on loopback | 10.2 / 13.7 | 8.9 / 10.0 |
| Open both inputs with 35 ms simulated latency | 180.3 / 182.5 | 114.7 / 121.1 |

**Refresh.** Both panels contained the same number of credits. The small inputs used the ordinary and same-name examples. The large inputs used 100 distinct flagged transfers, 50 ownership records and 50 relationship records per panel. One transfer in B lacked an owner. A local stub returned the same full response to both builds to isolate browser work. After four warmups, timing ran from a click on **Refresh** until the panel was ready and the browser had calculated layout. The old version replaced both the ledger and comparison on every read. The updated version kept both mounted on every read.

**Startup.** After three warmups, timing ran from navigation until both sample controls were usable and the mode was visible. The simulated connection used 10 Mbit/s down and 5 Mbit/s up. Preloading the two samples and mode allowed these requests to overlap with loading JavaScript. Gzip for public scripts and styles reduced the six resources from 66,899 to 25,622 encoded body bytes. Local startup times varied by a few milliseconds between runs. The strongest repeatable difference was on the simulated connection.

**Response size.** A separate in-memory HTTP test used the 100-credit fixture, a pending receipt, no preview and simulated session progress. A full response was 121,413 bytes. A status response was 483 bytes. Receipt, history and session state affect the size. The browser timings above exclude this payload saving.

These checks used no model calls or filing decisions. Agent inference and human review take additional time. See the separate [TrueForge session results](finale/live-results.md).
