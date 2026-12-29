declare module 'mp4box' {
  export interface MP4Info {
    timescale: number;
    duration: number;
    tracks?: Array<{ type?: string; codec?: string; name?: string }>;
  }
  export interface MP4File {
    onError: ((err: unknown) => void) | null;
    onReady: ((info: MP4Info) => void) | null;
    appendBuffer(buffer: ArrayBuffer & { fileStart: number }): number;
    flush(): void;
  }
  const MP4Box: { createFile(): MP4File };
  export default MP4Box;
}
