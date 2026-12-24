# Rules for coding agents
- TypeScript, strict, ES modules, imports with `.ts` extension. English identifiers and comments; UI text Turkish.
- No runtime dependency except `three` (visual layer only). `src/core` and `src/lang` are pure: no DOM, no three.
- `src/core/contract.ts`, `emulator.ts`, `machine.ts` are the shared contract. Do not edit them; report problems instead.
- Never weaken a test or special-case an input to make it pass. If something cannot be met, report it.
- Whole test suite must finish in under 60 s. Do not commit; do not install packages; touch only the files your task names.
