# Build deliverables and platform order

**Platform order superseded for the Rust rewrite by [ADR-0009](0009-rust-egui-stack.md) (macOS → Android/iOS → Windows, Windows last). The build rules below still apply.**

## Context

The clone targets macOS, Windows, Android, and iOS. CI already builds unsigned desktop apps on macOS and Windows and assembles the Android and iOS projects. The build Mac has the macOS and Android toolchains; full Xcode and signing credentials are follow-ups (GTD-275–278).

## Decision

- **CI builds all four targets** on every push: macOS and Windows desktop apps (unsigned), the Android debug APK, and the iOS simulator build.
- **Local builds** cover macOS and Android on the build Mac; iOS builds run in CI, or locally once Xcode is installed.
- **Platform order** for feature work and polish: macOS → Windows → Android → iOS.
- Builds stay **unsigned** until signing credentials exist; signing and notarization are tracked in GTD-275 (macOS), GTD-277 (Windows), GTD-278 (Android), and GTD-276 (iOS).

## Consequences

- Every push proves all four targets compile, even when a feature is only verified on macOS.
- Local development needs only the macOS and Android toolchains; iOS verification happens in CI until Xcode is installed.
- Distributing a build to people still needs Jerrison's own words, plus the signing credentials.
