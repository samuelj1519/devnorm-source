# Third-party notices

The [MIT license](LICENSE) covers original DevNorm code, specifications, standard and skill content. Third-party works retain their own terms and attribution.

The [upstream inventory](vendor/UPSTREAM.json) records the sources used by the project. [License texts and notices](delivery/licenses/) ship in the generated distribution and in every standalone skill. The compiler preserves those texts when assembling `THIRD_PARTY_NOTICES.md`.

The bundled CLI includes [Zod](delivery/licenses/zod/LICENSE) and the Babel parser distributed with [Prettier](delivery/licenses/prettier/LICENSE). See also the [Babel notices](delivery/licenses/prettier/THIRD-PARTY-NOTICES.md). The [lockfile](bun.lock) records dependency versions.

Ajv, TypeScript and Bun types support development. Bun, Git, Lean and Java/TLC come from the user's environment. The distribution contains none of their binaries.
