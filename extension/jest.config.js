module.exports = {
  testMatch: ['<rootDir>/tests/**/*.test.ts'],
  // Build output that contains a second package.json with the same name.
  modulePathIgnorePatterns: ['<rootDir>/jupyterlab_course_kit/'],
  transform: {
    '^.+\\.ts$': ['ts-jest', { tsconfig: '<rootDir>/tests/tsconfig.json' }]
  }
};
