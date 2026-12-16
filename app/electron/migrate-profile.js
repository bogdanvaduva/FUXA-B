// spec 026 ADR-003: the desktop app keeps its folders under bSCADA names; the first start copies the
// folders the FUXA-named app used, once. The old folder is never changed, so an older version still works.
const fs = require('fs');
const path = require('path');

// Chromium caches and lock files: rebuilt on demand, may be locked by a running old app
const SKIP = ['Cache', 'Code Cache', 'GPUCache', 'DawnCache', 'DawnGraphiteCache', 'DawnWebGPUCache',
    'ShaderCache', 'GrShaderCache', 'Crashpad', 'lockfile'];

function skipped(name, skip) {
    return skip.includes(name) || name.startsWith('Singleton');
}

/**
 * Copy oldDir to newDir once.
 * @returns {'exists'|'no-old'|'copied'|'failed'}
 */
function migrateFolder(oldDir, newDir, { skip = SKIP, log = console } = {}) {
    if (fs.existsSync(newDir)) {
        return 'exists';
    }
    if (!fs.existsSync(oldDir)) {
        return 'no-old';
    }
    const tmp = newDir + '.migrating';
    try {
        fs.rmSync(tmp, { recursive: true, force: true });
        fs.cpSync(oldDir, tmp, {
            recursive: true,
            filter: (src) => src === oldDir || !skipped(path.basename(src), skip)
        });
        fs.renameSync(tmp, newDir);
        log.log(`bSCADA: copied ${oldDir} to ${newDir}`);
        return 'copied';
    } catch (err) {
        try {
            fs.rmSync(tmp, { recursive: true, force: true });
        } catch (e) {
            // nothing more to clean
        }
        log.warn(`bSCADA: could not copy ${oldDir} to ${newDir}: ${err.message}`);
        return 'failed';
    }
}

module.exports = { migrateFolder, SKIP };
