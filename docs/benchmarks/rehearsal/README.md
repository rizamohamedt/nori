# Local TrueForge rehearsal, 16 December 2026

**16/16 recorded sessions passed on four known synthetic packets.** Each batch used the same four inputs. Only the fourth batch ran on `79b8fbc`. The [session data](sessions.json) gives the full local revisions and per-session measurements.

TrueForge 0.189.0 ran `qwen3.5:9b` through local Ollama with Nori’s TypeScript reviewer and a disposable register. A script answered the native approval prompts. Each session used six model calls and five tool calls. The exercise tested how the agent used those tools. It did not measure human judgment, standalone model accuracy or performance on unseen cases.

| Packet | Scripted outcome | Citations per run | 1 · `66fcbe1` | 2 · `ece4217` | 3 · `ece4217` | 4 · `79b8fbc` |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Compound | Filed as unresolved | 9/9 | 32.719 s | 25.575 s | 11.741 s | 12.463 s |
| Same name (`decoy`) | Denied, no filing | 10/10 | 15.734 s | 12.060 s | 10.081 s | 9.419 s |
| Corrected records (`ordinary`) | Filed as documented | 12/12 | 12.982 s | 9.949 s | 9.772 s | 9.218 s |
| 131,072 bytes (`limit`) | Filed as documented | 398/398 | 24.227 s | 21.354 s | 15.866 s | 14.244 s |

Processing time excludes the scripted approval pause. Host load varied. The 16 sessions used 249,863 input and 4,629 output tokens. The fourth batch accounted for 62,397 input and 1,154 output tokens.

## Checks and limits

All rows report the expected citations, zero extras, zero amount error and zero unsupported findings. Each of the 12 approved mock reports matched its receipt. All four denials left the register without a filing for that case. Corrected records required a fresh session and proposal, preserving the original denial. CSV downloads left case histories unchanged.

No recorded session failed. Replaying the same request key returned the existing decision in all 16 sessions. The archive gives no count of automatic retries. Seven separate offline tests covered failed setup and retry limits. They are excluded from the session count.

The JSON summarizes the project’s archived results. It includes SHA-256 digests of the source archive and each batch’s original session rows. It omits identifying details and raw transcripts. The measurements apply only to the listed revisions.
