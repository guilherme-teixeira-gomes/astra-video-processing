module.exports = {
  preset: "ts-jest",
  testEnvironment: "node",
  testTimeout: 20000,
  testMatch: ["**/tests/**/*.spec.ts"],
  collectCoverageFrom: ["src/useCases/**/*.ts", "src/messaging/messageHandler.ts"],
  coverageReporters: ['text','lcov'],
  coverageThreshold: {
    global: { statements: 70, branches: 50, functions: 70, lines: 70 }
  }
};
