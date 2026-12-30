# Meeting module deployment and rollback

The local candidate remains on `fix/meeting-admission` based on `d8c25813cc9cc1f1ab43f7431cb389f4b1baa098`. Perform this rehearsal on an authorized disposable HTTPS staging environment. Production promotion depends on the [release decisions](MEETING_MODULE_PHASE_3_FINAL_REPORT.md).

## Configuration

| Control | Staging requirement |
| --- | --- |
| Database | Use the repository's numbered PostgreSQL migration path and back up the staging fixture. Phase 3 adds no schema changes. |
| Fleet limits | Set `WORKSPACE_MEETING_SHARED_LIMITS=true` and the existing `CONNECT_REDIS_URL` on every serving API instance. The default is disabled for compatibility. Confirm the deployment's Redis URL reaches the same private Redis primary or supported failover endpoint from each replica. The local fleet rehearsal used explicit `CONNECT_REALTIME_BROKER=redis`. Keep the existing shared `CONNECT_REPLAY_CURSOR_KEY` or MFA-derived cursor key configuration consistent across replicas. |
| Redis durability | Put these ephemeral counters on a private Redis service whose persistence, failover and eviction policy preserve the effective budget across restarts. The current repository Redis overlay disables persistence. Verify Redis capacity, ensure these keys are ineligible for eviction, and test rate-limit state across rediscovery and failover before endorsing the fleet configuration. |
| Proxy | Restrict the API listener to approved ingress and trusted app networks. Pass only sanitized forwarding headers. Configure `WORKSPACE_EDGE_PROXY_CIDRS` for the actual immediate upstream of Caddy. Align `TRUSTED_PROXY_CIDRS` to the actual trusted hops seen by Go and verify an untrusted direct request cannot spoof its effective address. Keep legitimate corporate NAT bursts in the rehearsal. |
| Retry contract | Preserve the guest cookie attributes and route guest requests to all compatible API replicas. Proxy deadlines must leave time for the existing 30-second entry wait and the transaction. Keep credentials and raw guest bodies out of proxy and application logs. |
| Native QA | Use the Expo `staging` profile and set `EXPO_PUBLIC_STAGING_SERVER_URL` in the EAS preview environment to a private QA HTTPS endpoint before building. Deploy staging packages to approved devices. |
| Media | Use a staging LiveKit project and TURN credentials, signed webhooks and the [capacity matrix](MEETING_MODULE_CAPACITY_AND_INFRASTRUCTURE_REPORT.md). |

If the existing Redis service enforces ACLs, permit the configured application identity to run EVAL and the HGET, HSET, HINCRBY, PTTL and PEXPIRE operations against `workspace:meeting-entry:v1:*` in the selected database. Keep its existing realtime permissions. Expected health failures are observable by status and error code. Successful Redis calls do not expose the address digest to the client.

## Rollout rehearsal

1. Capture current release versions, database and hosting settings, Redis persistence and health, proxy route and trust settings, and the previous browser and app artifacts. Confirm the release's exact revision in GitHub Actions and record successful backend, web and mobile jobs. Back up configuration and the database.
2. Deploy the compatible Go API to every replica with the current clients. Keep the guest limiter setting identical across the fleet. Check pre-upgrade guest sessions, link use and past invitation history. Exercise the regular legacy redemption request before enabling recovery clients.
3. Smoke-test the exact Go and Next.js revision with the staging hostname. Then roll out the browser bundle and staging app. Rehearse refresh and recovery across API replicas. Do not reload a potentially interrupted join through a strict older backend that rejects the recovery field.
4. Turn on shared rate limits in staging. Drive valid same-NAT entries, failed redemption and preview budgets, address-specific fairness and process replacement. Simulate Redis refusal only in staging. Record `guest_entry_busy`, `guest_limits_unavailable`, `too_many_attempts`, SQL, queue depth and latency, pool waits, and LiveKit/TURN telemetry. Roll a replica during active browser and native sessions and observe drain behaviour.
5. Run the manual, mixed-load and media gates. Check repository CI and the signed native artifacts. Treat recurring 503s, duplicate quota, failed session recovery, admission oversubscription, incorrect forwarding or unplanned rate-limit resets as release stops.

```sh
cd /path/to/staging-checkout
git rev-parse HEAD
bash scripts/smoke-next-web.sh "$STAGE_ORIGIN" "$STAGE_REVISION"
```

## Native build procedure

The generated Android project pins Gradle 9.4.1. The NDK required by the generated build is `27.1.12297006`. On an authorized SDK installation, use the exact package IDs in a shell that preserves the semicolons. The candidate's Expo configuration resolves compile SDK 37, target SDK 36, build-tools 37.0.0 and CMake 3.22.1. The verified local toolchain uses Microsoft OpenJDK 21.0.13.1. Validate `source.properties` and the host's `toolchains/llvm/prebuilt` compiler under the selected SDK. Avoid altering the machine's existing SDK when following the isolated local procedure. [Android SDK Manager](https://developer.android.com/tools/sdkmanager) and [versioned NDK installation](https://developer.android.com/studio/projects/install-ndk).

```bat
"C:\Android\SDK\cmdline-tools\latest\bin\sdkmanager.bat" "--sdk_root=D:\SchachMeetingPhase3SDK" "ndk;27.1.12297006" "platforms;android-37" "build-tools;37.0.0" "cmake;3.22.1"
```

The successful local Windows assembly used a short checkout, `D:/p3native`, and an isolated Android SDK. For the generated scratch project only, it set the app’s `externalNativeBuild.cmake.buildStagingDirectory` to `D:/p3c` and passed `-DCMAKE_OBJECT_PATH_MAX=250` in `defaultConfig.externalNativeBuild.cmake.arguments`. The Windows checkout path and the temporary Gradle settings were kept out of the repository. The app resolved the AndroidX Core 1.18.0 artifacts through its configured repositories. The local debug-signed staging APK passed `apksigner verify` and `adb install` on Android 16 with an intentionally non-resolving staging URL. For connected QA, supply the disposable HTTPS endpoint at build time. [Android native build configuration](https://developer.android.com/studio/projects/gradle-external-native-builds) and [CMake object path limit](https://cmake.org/cmake/help/latest/variable/CMAKE_OBJECT_PATH_MAX.html).

Use valid Expo project access, internal distribution and an EAS preview environment already configured for the disposable HTTPS origin. The staging profile uses an Android APK. For iOS, use a registered testing device and the team's internal-distribution provisioning, or use the repository's staging configuration on an authorized Mac with Xcode and a simulator.

```sh
cd mobile
eas build --platform android --profile staging
eas build --platform ios --profile staging
```

Install the resulting staging packages on the intended devices, confirm package and revision, open the app and complete the [native meeting cases](MEETING_MODULE_MANUAL_QA_TEST_CASES.md). [Expo internal distribution](https://docs.expo.dev/build/internal-distribution/).

## Rollback rehearsal

1. Restore the previous browser assets and app release path first. Keep the recovery-capable API available through the 30-minute retry window so a committed guest can resolve a lost reply from the older page. Verify cached or open current clients have refreshed before downgrading to a strict older API.
2. If shared limits cause paging or availability problems, restore a healthy Redis path and verify budget continuity. If incident policy calls for disabling the opt-in flag, restore the verified edge limits first and apply the flag change across the entire fleet. Disabled replicas retain their local controls.
3. Revert the API only after browser compatibility is verified. Phase 3 requires no schema rollback. Avoid restoring a database backup over live meeting requests just to reverse the application release.
4. Verify revisions, health and worker/manifest smoke. Recheck existing guest sessions, link state, outstanding host decisions, established LiveKit media and revocation. Record the rollback revision, evidence and operator.
