/** observatory → bots+ 导出文件读取（bots-contract/v1；mtime 缓存，坏文件容错返回空）。 */
import fs from "node:fs/promises";
import path from "node:path";
import { observatoryExportV1, CONTRACT_VERSION, type ObservatoryExportV1 } from "../../shared/bots-contract.ts";

const EMPTY: ObservatoryExportV1 = {
  version: CONTRACT_VERSION,
  generatedAt: "",
  stopReasons: [],
  attention: [],
};

export class ObservatoryBridge {
  private readonly file: string;
  private cachedMtime = 0;
  private cached: ObservatoryExportV1 = EMPTY;

  constructor(file: string) {
    this.file = file;
  }

  /** 停因（F17/F18 消费）；文件缺失/坏 JSON → 空数组（降级不阻塞）。 */
  async stopReasons() {
    return (await this.refresh()).stopReasons;
  }

  async attention() {
    return (await this.refresh()).attention;
  }

  private async refresh(): Promise<ObservatoryExportV1> {
    let mtime = 0;
    try {
      mtime = (await fs.stat(this.file)).mtimeMs;
    } catch {
      this.cached = EMPTY;
      return this.cached;
    }
    if (mtime !== this.cachedMtime) {
      try {
        const raw = await fs.readFile(this.file, "utf8");
        this.cached = observatoryExportV1.parse(JSON.parse(raw));
        this.cachedMtime = mtime;
      } catch (error) {
        // 坏文件保留旧缓存；首次失败退空并告警（调用方日志）
        if (this.cachedMtime === 0) this.cached = EMPTY;
        console.warn("[bots-contract] observatory export 解析失败：", String(error).slice(0, 120));
      }
    }
    return this.cached;
  }
}
