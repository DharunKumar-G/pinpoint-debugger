# Pinpoint for VS Code

Open a project containing a recorded Pinpoint case and run **Pinpoint: Open Case**. The **Top suspects** view lists ranked source locations. **Pinpoint: Show Heatmap** highlights suspicious lines, and **Pinpoint: Jump to Bug** opens the highest-ranked location. **Pinpoint: Apply Verified Fix** applies a selected patch after checking its saved gate report.

Install Node.js and the companion Pinpoint CLI first. Verify that `pinpoint --help` works in a terminal, then restart VS Code so it sees the updated PATH. Install the VSIX using **Extensions: Install from VSIX**. For an explicit engine location, set `pinpoint.serverCommand` to an array containing the Node executable, the absolute path to the CLI’s installed main.js, `serve` and `--stdio`.
