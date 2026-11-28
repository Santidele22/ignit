import { Test, TestingModule } from '@nestjs/testing';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';

describe('AppController', () => {
  let appController: AppController;

  beforeEach(async () => {
    const app: TestingModule = await Test.createTestingModule({
      controllers: [AppController],
      providers: [AppService],
    }).compile();

    appController = app.get<AppController>(AppController);
  });

  describe('root', () => {
    it('should return "Hello World!"', () => {
      expect(appController.getHello()).toBe('Hello World!');
    });
  });

  describe('health (T1)', () => {
    it('returns 200 ok when SELECT 1 succeeds', async () => {
      const ds = { query: async () => [{ '?column?': 1 }] } as unknown as ConstructorParameters<typeof AppController>[1];
      const ctrl = new AppController(new AppService(), ds);
      const statusCalls: number[] = [];
      const res = { status: (code: number) => statusCalls.push(code) } as unknown as Parameters<AppController['getHealth']>[0];

      await expect(ctrl.getHealth(res)).resolves.toEqual({ status: 'ok', db: 'ok' });
      expect(statusCalls).toEqual([]);
    });

    it('returns 503 degraded when DB query fails', async () => {
      const ds = { query: async () => Promise.reject(new Error('db down')) } as unknown as ConstructorParameters<typeof AppController>[1];
      const ctrl = new AppController(new AppService(), ds);
      const statusCalls: number[] = [];
      const res = { status: (code: number) => statusCalls.push(code) } as unknown as Parameters<AppController['getHealth']>[0];

      await expect(ctrl.getHealth(res)).resolves.toEqual({ status: 'degraded', db: 'error' });
      expect(statusCalls).toEqual([503]);
    });
  });
});
