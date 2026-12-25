# M12-T02: new build after the old packages were removed

- Built on 25 December 2026, 12:10, from commit da72638f: test app `com.schachengineers.workspace.qa`, name Workplace, 1.0.0-qa, only arm64, code of the app inside, 135 MB. No env file inside. Only the test server is known.
- 135 MB = 85 native parts, 25 code and pictures (a development bundle, 24 before packing), 21 Java code, 4 other.
- M0 has no recorded size of the old Android app. Nearest old files: a debug build of 13 December with 105 MB (without looking whether its code is inside) and the store builds with 138 MB. They are other kinds of builds, so this is no exact comparison. An exact one needs a store build.
- Server test: TestRevocationMatrix failed in the big run on SQLite and passed three times when it ran alone, the last time on 25 December (265 s). The cause is not proven; the computer was very busy in the big run.
