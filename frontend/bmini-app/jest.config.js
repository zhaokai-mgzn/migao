/** @type {import('jest').Config} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'jsdom',
  roots: ['<rootDir>/tests'],
  setupFiles: ['<rootDir>/tests/setup.ts'],
  moduleNameMapper: {
    // 路径别名 @/* -> src/*
    '^@/(.*)$': '<rootDir>/src/$1',
    // 工人端共享业务层（issue #10298 试点）：@shared/* -> shared/*
    '^@shared/(.*)$': '<rootDir>/shared/$1',
    // Mock Taro
    '^@tarojs/taro$': '<rootDir>/tests/__mocks__/@tarojs/taro.ts',
    '^@tarojs/components$': '<rootDir>/tests/__mocks__/@tarojs/components.tsx',
    '^@tarojs/react$': '<rootDir>/tests/__mocks__/@tarojs/react.ts',
    // 忽略样式文件
    '\\.(css|scss|sass|less)$': '<rootDir>/tests/__mocks__/styleMock.ts',
    // 忽略图片
    '\\.(png|jpg|jpeg|gif|svg)$': '<rootDir>/tests/__mocks__/fileMock.ts',
  },
  transform: {
    '^.+\\.tsx?$': ['ts-jest', {
      tsconfig: {
        jsx: 'react-jsx',
        module: 'commonjs',
        esModuleInterop: true,
        allowSyntheticDefaultImports: true,
        strict: true,
        noImplicitAny: false,
        allowJs: true,
        baseUrl: './',
        paths: { '@/*': ['./src/*'], '@shared/*': ['./shared/*'] },
      },
    }],
    // 共享层是纯 ESM `.mjs`（浏览器 / node --test 直接跑同一份）：jest 下由 babel-jest
    // 按项目 babel 配置（babel-preset-taro 在 NODE_ENV=test 时输出 CJS）降级。
    '^.+\\.mjs$': 'babel-jest',
  },
  testMatch: ['<rootDir>/tests/**/*.test.{ts,tsx}'],
  moduleFileExtensions: ['ts', 'tsx', 'js', 'jsx', 'mjs', 'json'],
  collectCoverageFrom: [
    'src/**/*.{ts,tsx}',
    '!src/**/*.d.ts',
    '!src/**/*.scss',
    '!src/app.tsx',
    '!src/app.config.ts',
  ],
}
