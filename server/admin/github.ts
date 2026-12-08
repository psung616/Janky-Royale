/**
 * 어드민 설정을 GitHub 저장소에 커밋한다 (RC-037·D-017). 새 의존성 없이 Node 내장 fetch + GitHub REST API.
 * 환경변수: GITHUB_TOKEN(저장소 Contents 쓰기 + 학습엔 Actions 쓰기), GITHUB_REPO(예: psung616/Janky-Royale), GITHUB_BRANCH(기본 main),
 *   GITHUB_API_URL(기본 https://api.github.com — GitHub Enterprise·테스트용)
 * 여러 파일을 커밋 하나로 묶으려고 Git Data API(blob → tree → commit → ref)를 쓴다.
 */

export interface GitHubConfig {
  token: string;
  repo: string;
  branch: string;
  apiBase?: string;
}

export interface CommitInfo {
  sha: string;
  message: string;
  date: string;
  url: string;
}

type Fetch = typeof fetch;

export interface WorkflowRun {
  id: number;
  display_title: string;
  status: 'queued' | 'in_progress' | 'completed' | 'waiting' | 'requested' | 'pending';
  conclusion: string | null;
  created_at: string;
  run_started_at?: string;
  updated_at: string;
  html_url: string;
}

export interface WorkflowJob {
  name: string;
  status: string;
  conclusion: string | null;
  started_at: string | null;
  completed_at: string | null;
  html_url: string;
  steps?: { name: string; status: string; conclusion: string | null }[];
}

export function githubConfigFromEnv(env: NodeJS.ProcessEnv = process.env): GitHubConfig | null {
  const token = env.GITHUB_TOKEN?.trim();
  const repo = env.GITHUB_REPO?.trim();
  if (!token || !repo || !/^[\w.-]+\/[\w.-]+$/.test(repo)) return null;
  const apiBase = env.GITHUB_API_URL?.trim().replace(/\/$/, '');
  return { token, repo, branch: env.GITHUB_BRANCH?.trim() || 'main', ...(apiBase ? { apiBase } : {}) };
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
    const res = await this.fetchFn(`${this.cfg.apiBase ?? 'https://api.github.com'}/repos/${this.cfg.repo}${path}`, {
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
    if (res.status === 204) return {} as T;
    return (await res.json()) as T;
  }

  /** 브랜치 최신 상태의 파일 내용 (없으면 null). ref 를 주면 그 브랜치 */
  async readFile(path: string, ref = this.cfg.branch): Promise<string | null> {
    try {
      const r = await this.api<{ content: string; encoding: string; download_url?: string; size?: number }>('GET', `/contents/${path}?ref=${encodeURIComponent(ref)}`);
      // 1MB 넘는 파일은 content 가 비어 온다 → download_url 로
      if (!r.content && r.download_url) {
        const raw = await this.fetchFn(r.download_url, { headers: { authorization: `Bearer ${this.cfg.token}` } });
        return raw.ok ? await raw.text() : null;
      }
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

  /** 폴더의 파일 이름 목록 (없으면 빈 배열) */
  async listDir(path: string, ref: string): Promise<string[]> {
    try {
      const r = await this.api<{ name: string; type: string }[]>('GET', `/contents/${path}?ref=${encodeURIComponent(ref)}`);
      return Array.isArray(r) ? r.filter((x) => x.type === 'file').map((x) => x.name) : [];
    } catch (e) {
      if (String(e).includes('(404)')) return [];
      throw e;
    }
  }

  /** 워크플로 수동 실행 (RC-039 학습). 토큰에 Actions 쓰기 권한 필요 */
  async dispatchWorkflow(file: string, inputs: Record<string, string>): Promise<void> {
    await this.api('POST', `/actions/workflows/${encodeURIComponent(file)}/dispatches`, { ref: this.cfg.branch, inputs });
  }

  async workflowRuns(file: string, limit = 10): Promise<WorkflowRun[]> {
    const r = await this.api<{ workflow_runs: WorkflowRun[] }>('GET', `/actions/workflows/${encodeURIComponent(file)}/runs?per_page=${limit}`);
    return r.workflow_runs ?? [];
  }

  async runJobs(runId: number): Promise<WorkflowJob[]> {
    const r = await this.api<{ jobs: WorkflowJob[] }>('GET', `/actions/runs/${runId}/jobs?per_page=50`);
    return r.jobs ?? [];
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
