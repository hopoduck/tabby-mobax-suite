// Turns a raw transfer/file error into a Korean sentence for the UI. Two sources: russh, which
// stringifies an SFTP status as `Status(Status { id: 38, status_code: NoSuchFile, error_message:
// "No such file", ... })`, and Node's fs, whose errors carry a `code`. Anything unrecognised is
// returned as is, so no information is lost.

const SFTP_STATUS: Record<string, string> = {
  NoSuchFile: '서버에 파일이나 폴더가 없습니다. 이미 삭제되었거나 이동되었을 수 있습니다.',
  PermissionDenied: '서버에서 이 작업을 할 권한이 없습니다.',
  Failure: '서버가 요청을 처리하지 못했습니다.',
  BadMessage: '서버가 요청을 이해하지 못했습니다.',
  NoConnection: '서버와 연결되어 있지 않습니다.',
  ConnectionLost: '서버와의 연결이 끊어졌습니다.',
  OpUnsupported: '서버가 지원하지 않는 작업입니다.',
};

const LOCAL_CODE: Record<string, string> = {
  ENOENT: '이 PC에서 파일이나 폴더를 찾을 수 없습니다.',
  EACCES: '이 PC의 파일이나 폴더에 접근할 권한이 없습니다.',
  EPERM: '이 PC의 파일이나 폴더에 접근할 권한이 없습니다.',
  EBUSY: '이 PC의 다른 프로그램이 파일을 사용 중입니다.',
  ENOSPC: '이 PC의 디스크 공간이 부족합니다.',
  EEXIST: '이 PC에 같은 이름의 파일이나 폴더가 이미 있습니다.',
};

function rawText(err: unknown): string {
  return String((err as Error)?.message ?? err);
}

function localText(err: unknown): string | undefined {
  return LOCAL_CODE[String((err as { code?: unknown })?.code)];
}

function sftpStatus(err: unknown): string | null {
  const raw = rawText(err);
  const status = /status_code:\s*(\w+)/.exec(raw)?.[1];
  if (status) {
    return status;
  }
  if (/no ?such ?file/i.test(raw)) {
    return 'NoSuchFile';
  }
  return /permission ?denied/i.test(raw) ? 'PermissionDenied' : null;
}

/** True when the server reported a missing file or directory (not a missing local file). */
export function isNoSuchFile(err: unknown): boolean {
  return !localText(err) && sftpStatus(err) === 'NoSuchFile';
}

export function errorText(err: unknown): string {
  const local = localText(err);
  if (local) {
    return local;
  }
  const raw = rawText(err);
  const status = sftpStatus(err);
  const text = status ? SFTP_STATUS[status] : undefined;
  if (!text) {
    return raw;
  }
  // "Failure" covers everything SFTP has no code for (disk full, directory not empty, ...), so the
  // server's own wording is the only clue there, when it says more than "Failure".
  const detail = /error_message:\s*"([^"]*)"/.exec(raw)?.[1].trim();
  return status === 'Failure' && detail && !/^failure\.?$/i.test(detail)
    ? `${text} (${detail})`
    : text;
}

export interface TransferFailure {
  name: string;
  err: unknown;
}

/** "3개 실패" plus one line per distinct reason with the names it applies to. */
export function failureSummary(failures: TransferFailure[]): string {
  const byReason = new Map<string, string[]>();
  for (const { name, err } of failures) {
    const reason = errorText(err);
    byReason.set(reason, [...(byReason.get(reason) ?? []), name]);
  }
  const lines = Array.from(byReason, ([reason, names]) => `${names.join(', ')}: ${reason}`);
  return [`${failures.length}개 실패`, ...lines].join('\n');
}
