import { describe, it, expect, vi } from "vitest";
import { SQLJob, WebSocketTransport, SSHSingleTransport, LocalSingleTransport, Transport, BaseTransport } from "../src/index";

describe("Transport Abstraction", () => {
  it("SQLJob should use WebSocketTransport by default", () => {
    const job = new SQLJob();
    const transport = job.getTransport();
    expect(transport).toBeInstanceOf(WebSocketTransport);
  });

  it("SQLJob should accept custom transport", () => {
    class MockTransport extends WebSocketTransport {
      // Mock implementation
    }
    
    const customTransport = new MockTransport();
    const job = new SQLJob({}, customTransport);
    const transport = job.getTransport();
    expect(transport).toBe(customTransport);
  });

  it("getSocket() should return WebSocket for WebSocketTransport", () => {
    const job = new SQLJob();
    // Socket will be undefined until connected, but method should exist
    expect(job.getSocket).toBeDefined();
    expect(typeof job.getSocket).toBe("function");
  });

  it("Transport interface should be properly exported", () => {
    expect(WebSocketTransport).toBeDefined();
    expect(typeof WebSocketTransport).toBe("function");
  });
});

describe("SQLJob.send with a failing transport (issue #131)", () => {
  it("rejects the request instead of raising an unhandled rejection", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      // Never connected, same state as a socket closed after a server restart
      const job = new SQLJob();
      await expect(job.send({ id: "test-1", type: "ping" } as any)).rejects.toThrow(
        "WebSocket is not connected"
      );
      // Give Node a chance to report any unhandled rejection
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(unhandled).not.toHaveBeenCalled();
      expect(job.getRunningCount()).toBe(0);
      expect(job.getStatus()).not.toBe("busy");
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });
});

describe("SQLJob status when the connection is lost", () => {
  class FakeTransport extends BaseTransport {
    async connect(): Promise<void> {
      this.connected = true;
    }
    async send(request: any): Promise<void> {
      if (!this.connected) throw new Error("Fake transport is not connected");
      // Answer the connect request like the real server would
      setImmediate(() => this.emitResponse({ id: request.id, success: true, job: "FAKE/JOB" } as any));
    }
    async close(): Promise<void> {
      this.connected = false;
    }
    simulateServerRestart() {
      this.connected = false;
      this.notifyConnectionFailure(1006, "");
    }
  }

  it("marks the job as ended when the transport closes", async () => {
    const transport = new FakeTransport();
    const job = new SQLJob({}, transport);
    await job.connect({ host: "x", user: "x", password: "x" });
    expect(job.getStatus()).toBe("ready");

    transport.simulateServerRestart();
    expect(job.getStatus()).toBe("ended");
  });

  it("keeps the job ended when a request is sent after the connection was lost", async () => {
    const transport = new FakeTransport();
    const job = new SQLJob({}, transport);
    await job.connect({ host: "x", user: "x", password: "x" });
    transport.simulateServerRestart();

    await expect(job.execute("select 1 from sysibm.sysdummy1")).rejects.toThrow(
      "Fake transport is not connected"
    );
    expect(job.getStatus()).toBe("ended");
  });
});

describe("SQLJob.withConfig transport auto-inference", () => {
    it("should infer ssh-single transport when sshSingle config is provided without transport flag", () => {
      const job = SQLJob.withConfig({
        sshSingle: {
          exec: vi.fn(),
        },
      });
      expect(job.getTransport()).toBeInstanceOf(SSHSingleTransport);
    });

    it("should infer local-single transport when localSingle config is provided without transport flag", () => {
      const job = SQLJob.withConfig({
        localSingle: {},
      });
      expect(job.getTransport()).toBeInstanceOf(LocalSingleTransport);
    });

    it("should default to websocket transport when only daemon config is provided", () => {
      const job = SQLJob.withConfig({
        daemon: { host: "example.com", user: "USER", password: "PASSWORD" },
      });
      expect(job.getTransport()).toBeInstanceOf(WebSocketTransport);
    });

    it("should respect explicit transport flag even if other configs are present", () => {
      const job = SQLJob.withConfig({
        transport: "websocket",
        sshSingle: { exec: vi.fn() },
      });
      expect(job.getTransport()).toBeInstanceOf(WebSocketTransport);
    });
  });


