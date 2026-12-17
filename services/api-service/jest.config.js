module.exports = {
  preset: "ts-jest",
  testEnvironment: "node",
  testTimeout: 20000,
  testMatch: ["**/tests/**/*.spec.ts"],
  collectCoverageFrom: [
    "src/useCases/**/*.ts",
    "src/middlewares/**/*.ts"
  ],
  coverageReporters: ['text','lcov'],
  coverageThreshold: {
    global: { statements: 80, branches: 60, functions: 80, lines: 80 }
  }
};
