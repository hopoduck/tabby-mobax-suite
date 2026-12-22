import { describe, it, expect } from 'vitest';
import { errorText, failureSummary, isNoSuchFile } from './errorText';

const status = (code: string, message: string): Error =>
  new Error(
    `Status(Status { id: 38, status_code: ${code}, error_message: "${message}", language_tag: "" })`,
  );
const local = (code: string): Error =>
  Object.assign(new Error(`${code}: no such file or directory, open 'C:\\x'`), { code });

describe('errorText', () => {
  it('translates SFTP statuses', () => {
    expect(errorText(status('NoSuchFile', 'No such file'))).toContain(
      '서버에 파일이나 폴더가 없습니다',
    );
    expect(errorText(status('PermissionDenied', 'Permission denied'))).toContain('권한이 없습니다');
  });

  it('keeps the server wording of a Failure only when it is informative', () => {
    expect(errorText(status('Failure', 'Failure'))).toBe('서버가 요청을 처리하지 못했습니다.');
    expect(errorText(status('Failure', 'Directory not empty'))).toBe(
      '서버가 요청을 처리하지 못했습니다. (Directory not empty)',
    );
  });

  it('attributes Node errors to this PC', () => {
    expect(errorText(local('ENOENT'))).toContain('이 PC');
    expect(errorText(local('ENOSPC'))).toContain('디스크 공간');
  });

  it('returns unknown errors and non-Error values unchanged', () => {
    expect(errorText(new Error('something odd'))).toBe('something odd');
    expect(errorText('plain')).toBe('plain');
    expect(errorText(status('Brand9', 'x'))).toContain('Brand9');
  });
});

describe('isNoSuchFile', () => {
  it('is true for a server status, false for a missing local file', () => {
    expect(isNoSuchFile(status('NoSuchFile', ''))).toBe(true);
    expect(isNoSuchFile('No such file')).toBe(true);
    expect(isNoSuchFile(local('ENOENT'))).toBe(false);
    expect(isNoSuchFile(status('PermissionDenied', ''))).toBe(false);
  });
});

describe('failureSummary', () => {
  it('groups names by reason', () => {
    const denied = status('PermissionDenied', '');
    expect(
      failureSummary([
        { name: 'a', err: denied },
        { name: 'b', err: status('NoSuchFile', '') },
        { name: 'c', err: denied },
      ]).split('\n'),
    ).toEqual([
      '3개 실패',
      'a, c: 서버에서 이 작업을 할 권한이 없습니다.',
      'b: 서버에 파일이나 폴더가 없습니다. 이미 삭제되었거나 이동되었을 수 있습니다.',
    ]);
  });
});
