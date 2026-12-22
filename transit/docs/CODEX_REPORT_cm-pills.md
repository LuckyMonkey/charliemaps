# Charlie Maps: line pills and map choices

- Replaced the Lines panel and From/To line lists with a shared, grouped pill picker. The Bus pill opens all bus routes in numeric-first order, with frequent-service and alert markers and a Lines back control. Existing explicit search remains available without opening a keyboard when the picker opens.
- Applied the same full-size line pills to the station panel. Choice pills have 44 px minimum targets and 8 px spacing.
- Map hit testing now collects visible vehicles, stations, and lines within the input radius (18 px for touch, 10 px for mouse). Multiple hits open a chooser at the tap; a single hit retains its existing action. The chooser can also be dismissed.
- Added tests for numeric/lettered bus route ordering and nearby parallel lines, including segment endpoints.

Validation: `nice -n 10 bash -c 'cd transit/web && npm test && npm run build'` passed (5 test files and production build); `git diff --check` passed. No browser or touch-device interaction test was performed. Existing worktree changes were retained. No network, service management, or commits were used.
