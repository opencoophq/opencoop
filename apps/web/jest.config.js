/** @type {import('jest').Config} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'jsdom',
  roots: ['<rootDir>/src'],
  transform: { '\\.md$': '<rootDir>/jest-md-transform.js' },
  testMatch: ['**/*.spec.ts'],
  globalSetup: '<rootDir>/jest.global-setup.js',
};
