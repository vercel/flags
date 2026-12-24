import { waitUntil as defaultWaitUntil } from '@vercel/functions';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Controller } from './controller';
import { createClient, flagsClient, resetDefaultFlagsClient } from './index';

vi.mock('./controller', () => ({ Controller: vi.fn() }));

describe('client', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    vi.clearAllMocks();
    resetDefaultFlagsClient();
    process.env = { ...originalEnv };
    delete process.env.FLAGS;
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  describe('createClient', () => {
    it('should create a client with a valid SDK key', () => {
      const client = createClient('vf_server_test_key');

      expect(Controller).toHaveBeenCalledWith({
        auth: expect.objectContaining({ sdkKey: 'vf_server_test_key' }),
        waitUntil: defaultWaitUntil,
      });
      expect(client).toBeDefined();
    });

    it('should create a client from a connection string', () => {
      const connectionString =
        'flags:edgeConfigId=ecfg_123&edgeConfigToken=token&sdkKey=vf_client_conn_key';
      const client = createClient(connectionString);

      expect(Controller).toHaveBeenCalledWith({
        auth: expect.objectContaining({ sdkKey: 'vf_client_conn_key' }),
        waitUntil: defaultWaitUntil,
      });
      expect(client).toBeDefined();
    });

    it('should create an OIDC-authenticated client with options as the first argument', () => {
      const client = createClient({ stream: false, polling: false });

      expect(Controller).toHaveBeenCalledWith({
        auth: expect.objectContaining({ sdkKey: undefined }),
        stream: false,
        polling: false,
        waitUntil: defaultWaitUntil,
      });
      expect(client).toBeDefined();
    });

    it('should name the own project in the origin of an OIDC-authenticated client', () => {
      process.env.VERCEL_PROJECT_ID = 'prj_own';

      const client = createClient();

      expect(client).toMatchObject({
        origin: {
          provider: 'vercel',
          sdkKey: undefined,
          projectId: 'prj_own',
        },
      });
    });

    it('should not name the own project in the origin of a client with an SDK key', () => {
      process.env.VERCEL_PROJECT_ID = 'prj_own';

      const client = createClient('vf_server_test_key');

      expect(client).toMatchObject({
        origin: { provider: 'vercel', sdkKey: 'vf_server_test_key' },
      });
    });

    it('should pass clientName to the controller', () => {
      const client = createClient('vf_server_test_key', {
        clientName: 'checkout',
      });

      expect(Controller).toHaveBeenCalledWith({
        auth: expect.objectContaining({ sdkKey: 'vf_server_test_key' }),
        clientName: 'checkout',
        waitUntil: defaultWaitUntil,
      });
      expect(client).toBeDefined();
    });

    it('should prefer a custom waitUntil over the default', () => {
      const customWaitUntil = vi.fn();

      createClient('vf_server_test_key', { waitUntil: customWaitUntil });

      expect(Controller).toHaveBeenCalledWith({
        auth: expect.objectContaining({ sdkKey: 'vf_server_test_key' }),
        waitUntil: customWaitUntil,
      });
    });

    it('keeps experimental_reportExposures out of the controller options', () => {
      const reportExposures = vi.fn();

      createClient('vf_server_test_key', {
        stream: false,
        experimental_reportExposures: reportExposures,
      });

      expect(Controller).toHaveBeenCalledWith({
        auth: expect.objectContaining({ sdkKey: 'vf_server_test_key' }),
        stream: false,
        waitUntil: defaultWaitUntil,
      });
    });

    it('should throw for empty SDK key', () => {
      expect(() => createClient('')).toThrow(
        '@vercel/flags-core: Missing sdkKey',
      );
    });

    it('should throw for invalid connection string', () => {
      expect(() => createClient('invalid_string')).toThrow(
        '@vercel/flags-core: Missing sdkKey',
      );
    });

    it('should throw for connection string without sdkKey param', () => {
      expect(() =>
        createClient('flags:edgeConfigId=ecfg_123&edgeConfigToken=token'),
      ).toThrow('@vercel/flags-core: Missing sdkKey');
    });
  });

  describe('flagsClient proxy', () => {
    it('should not create client until property is accessed', () => {
      process.env.FLAGS = 'vf_server_test_key';

      // Just getting flagsClient shouldn't create anything
      expect(Controller).not.toHaveBeenCalled();

      // Accessing a property should trigger creation
      const _ = flagsClient.evaluate;

      expect(Controller).toHaveBeenCalledTimes(1);
    });

    it('should create an OIDC-authenticated default client if FLAGS env var is missing', () => {
      delete process.env.FLAGS;

      const _ = flagsClient.evaluate;

      expect(Controller).toHaveBeenCalledWith({
        auth: expect.objectContaining({ sdkKey: undefined }),
        waitUntil: defaultWaitUntil,
      });
    });

    it('should throw if FLAGS env var has invalid value', () => {
      process.env.FLAGS = 'invalid_value';

      expect(() => flagsClient.evaluate).toThrow(
        '@vercel/flags-core: Missing sdkKey',
      );
    });

    it('should cache the client after first access', () => {
      process.env.FLAGS = 'vf_server_test_key';

      // Access multiple properties
      const _ = flagsClient.evaluate;
      const __ = flagsClient.initialize;
      const ___ = flagsClient.shutdown;

      // Should only create client once
      expect(Controller).toHaveBeenCalledTimes(1);
    });

    it('should use FLAGS env var to create default client', () => {
      process.env.FLAGS = 'vf_server_env_key';

      const _ = flagsClient.evaluate;

      expect(Controller).toHaveBeenCalledWith({
        auth: expect.objectContaining({ sdkKey: 'vf_server_env_key' }),
        waitUntil: defaultWaitUntil,
      });
    });

    it('should support FLAGS as connection string', () => {
      process.env.FLAGS =
        'flags:edgeConfigId=ecfg_123&edgeConfigToken=token&sdkKey=vf_client_flags_key';

      const _ = flagsClient.evaluate;

      expect(Controller).toHaveBeenCalledWith({
        auth: expect.objectContaining({ sdkKey: 'vf_client_flags_key' }),
        waitUntil: defaultWaitUntil,
      });
    });
  });

  describe('resetDefaultFlagsClient', () => {
    it('should clear the cached client', () => {
      process.env.FLAGS = 'vf_server_test_key';

      // Access to create client
      const _ = flagsClient.evaluate;
      expect(Controller).toHaveBeenCalledTimes(1);

      // Reset
      resetDefaultFlagsClient();

      // Access again should create new client
      const __ = flagsClient.initialize;
      expect(Controller).toHaveBeenCalledTimes(2);
    });

    it('should allow reconfiguration after reset', () => {
      process.env.FLAGS = 'vf_server_first_key';

      // Access with first key
      const _ = flagsClient.evaluate;
      expect(Controller).toHaveBeenCalledWith({
        auth: expect.objectContaining({ sdkKey: 'vf_server_first_key' }),
        waitUntil: defaultWaitUntil,
      });

      // Reset and change env
      resetDefaultFlagsClient();
      process.env.FLAGS = 'vf_client_second_key';

      // Access again with new key
      const __ = flagsClient.initialize;
      expect(Controller).toHaveBeenCalledWith({
        auth: expect.objectContaining({ sdkKey: 'vf_client_second_key' }),
        waitUntil: defaultWaitUntil,
      });
    });
  });
});
