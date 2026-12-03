# Recorded registry answers

Each file is what `npmRegistryClient` returned for one package on 2026-12-03 (from registry.npmjs.org and
api.npmjs.org, with `systemClock`): `{ packument, weeklyDownloads }`, `null` when the registry had no such
package. Scoped names use `__` for `/`. Tests read them through a fake `RegistryClient`, so they never touch the
network. To refresh one, run the client against the real registry once and write its answer the same way.
