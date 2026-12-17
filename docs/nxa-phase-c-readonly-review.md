# NXA Phase C review projection (read-only)

This is a review overlay based on the active Glass dashboard deployment. Do not deploy this Git branch as a complete Vercel checkout: its Git base predates other live overlays. Apply the two HTML files and the CommonJS projection to the currently validated Vercel source map. Keep the existing rewrite through the browse lambda and leave the standalone facade out of the Vercel source map.

The established Owner check gates access to the production NXA origin. The feed reads the owner's research rows and their matching active draft's current, immutable feedback state. It does not call the feedback writer, acquire queue leases or contact Gemini. A request without a valid Owner session is rejected, and POST returns 405. Projected review IDs and notes resembling credentials or isolated identifiers are suppressed.

The flat fields are review_status, decision_id, reason_code, note, score_before, score_after, score_delta, dimension_deltas, requires_validation, and score_history. Prior owner_review fields are retained for compatibility. UNREVIEWED has null metadata and an empty history. The display never promotes DRAFT and cannot clear the validation label for technical-only evidence.

Run the targeted suite with `node --test tests/phase-c-readonly.test.cjs`. For a disposable browser fixture, run it with `NXA_LOCAL_FIXTURE=1`. The generated files under local-check/ are not deployable. The production project was only read; no feedback was inserted for testing.

Regression command: `node --test tests/phase-c-readonly.test.cjs tests/opportunity-feed.test.mjs tests/opportunity-routing.test.mjs review/nxa-opportunity-review.test.mjs`. The separate `tests/phase-c-mobile-check.cjs` browser check uses a disposable 360 px fixture, Playwright Core 1.57.0 and Chromium 143; it is not called by production.
