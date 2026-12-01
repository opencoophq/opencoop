// Jest counterpart of the webpack `asset/source` rule: `import md from './x.md'` yields the raw text.
module.exports = {
  process(source) {
    return { code: `module.exports = ${JSON.stringify(source)};` };
  },
};
