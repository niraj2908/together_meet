# Accessibility acceptance

Target [WCAG 2.2 AA](https://www.w3.org/TR/WCAG22/) reviewed 2026-12-18. Conformance requires manual and automated evidence on implemented journeys.

- Verify keyboard-only admission, moderation, editor escape, consent withdrawal and emergency stop. Restore visible, unobscured focus after dialogs. Provide alternatives to dragging and gestures.
- Test text contrast of 4.5:1 for normal and 3:1 for large text, and 3:1 for required non-text indicators over bright and dark video. Aim for 44 CSS pixel touch targets and verify AA minimum size or spacing exceptions.
- Check reflow at 320 CSS pixels, zoom, portrait and landscape. Test Indic combining marks, Urdu RTL and mixed-direction code. Keep captions adjustable and clear of controls.
- Test screen reader labels, live caption speaker changes, accessible authentication and status announcements without flooding. Preserve manual reactions, disable celebration motion under reduced motion and prevent unsafe flashing. Never rely on color or sound alone.

## Account journey

Use the [account controls](DESIGN_SYSTEM.md) with Tab, Shift+Tab, Enter and Escape. Check field labels, autocomplete purposes, reveal names, error descriptions and focus after cancellation. Expand a session with a keyboard and read the local timestamps. Confirm destructive actions describe the affected sessions and use a fresh password check. Exercise narrow dialogs with a short viewport and verify both actions remain reachable.

The [Chrome review](../reports/STAGE_02_2C_2_DESIGN_SYSTEM.md) covers selected keyboard, zoom, motion, contrast and accessibility-tree checks. Before claiming conformance, run manual screen-reader and password-manager journeys, physical touch keyboards, user text spacing, non-Latin fonts and additional browser engines.
