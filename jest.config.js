module.exports = {
  clearMocks: true,
  coverageDirectory: 'coverage',
  testEnvironment: 'node',
  testMatch: ['**/?(*.)+(spec|test).[t]s?(x)'],
  preset: 'ts-jest',
  // envalid ships only ES modules, so compile it to CommonJS for Jest
  transform: {
    '^.+\\.tsx?$': 'ts-jest',
    '/node_modules/envalid/.+\\.js$': [
      'ts-jest',
      { tsconfig: { allowJs: true } },
    ],
  },
  transformIgnorePatterns: ['/node_modules/(?!envalid/)'],
  setupFiles: ['./src/__tests__/block-network.ts'],
  globalSetup: './src/__tests__/setup.ts',
  globalTeardown: './src/__tests__/teardown.ts',
};
