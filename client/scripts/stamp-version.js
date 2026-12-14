'use strict';

/**
 * npm prebuild: write <base>-<commit number of the Build commit> to the package.json files
 * (tools/version.js --write --next). Skipped where the tool is not there (Docker build context).
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const tool = path.join(__dirname, '..', '..', 'tools', 'version.js');
if (fs.existsSync(tool)) {
    const result = spawnSync(process.execPath, [tool, '--write', '--next'], { stdio: 'inherit' });
    process.exit(result.status || 0);
}
