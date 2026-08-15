const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const [outputFile, ...inputFiles] = process.argv.slice(2);
if (!outputFile || !inputFiles.length) {
  throw new Error('Usage: node write-checksums.js OUTPUT FILE...');
}

const lines = inputFiles.map((filePath) => {
  const hash = crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
  return `${hash} *${path.basename(filePath)}`;
});

fs.mkdirSync(path.dirname(path.resolve(outputFile)), { recursive: true });
fs.writeFileSync(outputFile, `${lines.join('\n')}\n`, 'utf8');
console.log(`Wrote ${outputFile}`);
