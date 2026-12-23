import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ACK_EVERY_BYTES, HIDDEN_BACKLOG_BYTES, createOutputAck, type ReportOutput } from "./outputAck";

let hidden = false;
const report = vi.fn<ReportOutput>();

describe("createOutputAck", () => {
  beforeEach(() => {
    hidden = false;
    report.mockReset();
    vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
  });
  afterEach(() => vi.restoreAllMocks());

  it("reports output once it is parsed, not when it arrives", () => {
    const ack = createOutputAck(report);
    ack.onReceived(ACK_EVERY_BYTES);
    expect(report).not.toHaveBeenCalled();
    ack.onParsed(ACK_EVERY_BYTES);
    expect(report.mock.calls).toEqual([[ACK_EVERY_BYTES, ACK_EVERY_BYTES]]);
  });

  it("sends one report for many small messages", () => {
    const ack = createOutputAck(report);
    for (let i = 0; i < 128; i++) {
      ack.onReceived(1024);
      ack.onParsed(1024);
    }
    expect(report.mock.calls).toEqual([
      [ACK_EVERY_BYTES, ACK_EVERY_BYTES],
      [2 * ACK_EVERY_BYTES, 2 * ACK_EVERY_BYTES],
    ]);
  });

  it("answers an empty message at once with the current totals", () => {
    const ack = createOutputAck(report);
    ack.onReceived(30);
    ack.onParsed(10);
    ack.onReceived(0);
    expect(report.mock.calls).toEqual([[30, 10]]);
  });

  it("does not wait for the parser in a hidden window, up to a limit", () => {
    hidden = true;
    const ack = createOutputAck(report);
    ack.onReceived(HIDDEN_BACKLOG_BYTES);
    expect(report).toHaveBeenLastCalledWith(HIDDEN_BACKLOG_BYTES, HIDDEN_BACKLOG_BYTES);
    ack.onReceived(ACK_EVERY_BYTES);
    expect(report).toHaveBeenCalledTimes(1);
    ack.onParsed(ACK_EVERY_BYTES);
    const total = HIDDEN_BACKLOG_BYTES + ACK_EVERY_BYTES;
    expect(report).toHaveBeenLastCalledWith(total, total);
  });

  it("releases output that was waiting when the window is hidden, on the next question", () => {
    const ack = createOutputAck(report);
    ack.onReceived(ACK_EVERY_BYTES);
    hidden = true;
    ack.onReceived(0);
    expect(report.mock.calls).toEqual([[ACK_EVERY_BYTES, ACK_EVERY_BYTES]]);
  });

  it("never lowers its report when the window is shown again", () => {
    hidden = true;
    const ack = createOutputAck(report);
    ack.onReceived(ACK_EVERY_BYTES);
    hidden = false;
    ack.onReceived(0);
    expect(report).toHaveBeenLastCalledWith(ACK_EVERY_BYTES, ACK_EVERY_BYTES);
  });
});
