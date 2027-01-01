const nextJest = require('next/jest');

const createJestConfig = nextJest({ dir: './' });

module.exports = createJestConfig({
  testEnvironment: 'jsdom',
  setupFilesAfterEnv: ['<rootDir>/jest.setup.js'],
  moduleNameMapper: {
    '^@vercel/analytics$': '<rootDir>/node_modules/@vercel/analytics/dist/index.js',
    '^@/(.*)$': '<rootDir>/src/$1',
  },
});
