/**
 * 어드민 설정을 GitHub 저장소에 커밋한다 (RC-037·D-017). 새 의존성 없이 Node 내장 fetch + GitHub REST API.
 * 환경변수: GITHUB_TOKEN(저장소 Contents 쓰기 권한), GITHUB_REPO(예: psung616/Janky-Royale), GITHUB_BRANCH(기본 main)
 * 여러 파일을 커밋 하나로 묶으려고 Git Data API(blob → tree → commit → ref)를 쓴다.
 */

export interface GitHubConfig {
  token: string;
  repo: string;
  branch: string;
}

export interface CommitInfo {
  sha: string;
  message: string;
  date: string;
  url: string;
}

type Fetch = typeof fetch;

export function githubConfigFromEnv(env: NodeJS.ProcessEnv = process.env): GitHubConfig | null {
  const token = env.GITHUB_TOKEN?.trim();
  const repo = env.GITHUB_REPO?.trim();
  if (!token || !repo || !/^[\w.-]+\/[\w.-]+$/.test(repo)) return null;
  return { token, repo, branch: env.GITHUB_BRANCH?.trim() || 'main' };
}

export class GitHubClient {
  private readonly cfg: GitHubConfig;
  private readonly fetchFn: Fetch;

  constructor(cfg: GitHubConfig, fetchFn: Fetch = fetch) {
    this.cfg = cfg;
    this.fetchFn = fetchFn;
  }

  get repo(): string {
    return this.cfg.repo;
  }

  get branch(): string {
    return this.cfg.branch;
  }

  private async api<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await this.fetchFn(`https://api.github.com/repos/${this.cfg.repo}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${this.cfg.token}`,
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        'user-agent': 'janky-royale-admin',
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`GitHub ${method} ${path} 실패 (${res.status}): ${text.slice(0, 200)}`);
    }
    return (await res.json()) as T;
  }

  /** 브랜치 최신 상태의 파일 내용 (없으면 null) */
  async readFile(path: string): Promise<string | null> {
    try {
      const r = await this.api<{ content: string; encoding: string }>('GET', `/contents/${path}?ref=${encodeURIComponent(this.cfg.branch)}`);
      return Buffer.from(r.content, r.encoding === 'base64' ? 'base64' : 'utf8').toString('utf8');
    } catch (e) {
      if (String(e).includes('(404)')) return null;
      throw e;
    }
  }

  /** 파일 여러 개를 커밋 하나로 브랜치에 올린다. 브랜치가 그새 움직였으면 한 번 다시 시도 */
  async commitFiles(files: { path: string; content: string }[], message: string): Promise<CommitInfo> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.commitOnce(files, message);
      } catch (e) {
        if (attempt >= 1 || !String(e).includes('(422)')) throw e;
      }
    }
  }

  private async commitOnce(files: { path: string; content: string }[], message: string): Promise<CommitInfo> {
    const ref = await this.api<{ object: { sha: string } }>('GET', `/git/ref/heads/${encodeURIComponent(this.cfg.branch)}`);
    const parent = ref.object.sha;
    const parentCommit = await this.api<{ tree: { sha: string } }>('GET', `/git/commits/${parent}`);
    const tree = [];
    for (const f of files) {
      const blob = await this.api<{ sha: string }>('POST', '/git/blobs', { content: Buffer.from(f.content, 'utf8').toString('base64'), encoding: 'base64' });
      tree.push({ path: f.path, mode: '100644', type: 'blob', sha: blob.sha });
    }
    const newTree = await this.api<{ sha: string }>('POST', '/git/trees', { base_tree: parentCommit.tree.sha, tree });
    const commit = await this.api<{ sha: string; html_url: string; committer: { date: string } }>('POST', '/git/commits', {
      message,
      tree: newTree.sha,
      parents: [parent],
      author: { name: 'Janky Royale 어드민', email: 'admin@janky-royale.invalid' },
    });
    await this.api('PATCH', `/git/refs/heads/${encodeURIComponent(this.cfg.branch)}`, { sha: commit.sha, force: false });
    return { sha: commit.sha, message, date: commit.committer?.date ?? new Date().toISOString(), url: commit.html_url };
  }

  /** data/ 를 바꾼 최근 커밋 (저장 이력 화면) */
  async recentCommits(limit = 15): Promise<CommitInfo[]> {
    const list = await this.api<{ sha: string; html_url: string; commit: { message: string; committer: { date: string } } }[]>(
      'GET',
      `/commits?sha=${encodeURIComponent(this.cfg.branch)}&path=data&per_page=${limit}`,
    );
    return list.map((c) => ({ sha: c.sha, message: c.commit.message, date: c.commit.committer.date, url: c.html_url }));
  }
}
