# #0028 Global npm update left a retired Codex package after Windows returned EPERM when unlinking its executable.

- 2026-12-23T13:59:35Z `issue`: Global npm update left a retired Codex package after Windows returned EPERM when unlinking its executable.
- 2026-12-23T14:01:33Z `attempt`: Restart Manager confirmed two old CMD sessions lock the retired binary. Windows denied both ordinary and POSIX deletion on a temporary running executable. (failed)
- 2026-12-23T14:02:11Z `attempt`: On a disposable copy, Windows also refused replacing the mapped executable with POSIX rename. Test copy cleaned up, real Codex sessions unchanged. (failed)
- 2026-12-23T14:03:48Z `attempt`: Moved only the verified retired npm folder to user Temp. Started one-time cleanup after old CLI sessions exit. CMD still reports 0.180.0. (partial)
- 2026-12-23T14:04:25Z `fix`: Verified only the active package remains in npm and CMD and npm both report 0.180.0. All sessions preserved. One-time Temp cleanup waits for both old CLI sessions to exit. Final disk reclamation is pending.
