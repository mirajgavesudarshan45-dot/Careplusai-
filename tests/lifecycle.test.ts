import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../server/app.ts';
import type { CreatedApp } from '../server/app.ts';

const VALID_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex',
);

interface JsonResponse<T = Record<string, unknown>> {
  status: number;
  data: T;
  headers: Headers;
}

describe('CivicPulse AI End-to-End API Lifecycle', () => {
  let tmpDir: string;
  let created: CreatedApp;
  let server: http.Server;
  let baseUrl: string;
  let savedAdminPasscode: string | undefined;

  let adminToken = '';
  let citizen1Token = '';
  let citizen2Token = '';
  let officerToken = '';
  let officerId = '';
  let customDeptId = '';
  let complaint1Id = '';
  let complaint1Ref = '';
  let complaint2Id = '';

  async function api<T = Record<string, unknown>>(
    endpoint: string,
    options: { method?: string; token?: string; body?: unknown; formData?: FormData } = {},
  ): Promise<JsonResponse<T>> {
    const headers: Record<string, string> = {};
    if (options.token) headers.Authorization = `Bearer ${options.token}`;
    let body: BodyInit | undefined;
    if (options.formData) {
      body = options.formData;
    } else if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(options.body);
    }
    const res = await fetch(`${baseUrl}${endpoint}`, {
      method: options.method ?? 'GET',
      headers,
      body,
    });
    const text = await res.text();
    const data = text ? (JSON.parse(text) as T) : ({} as T);
    return { status: res.status, data, headers: res.headers };
  }

  before(async () => {
    savedAdminPasscode = process.env.ADMIN_PASSCODE;
    delete process.env.ADMIN_PASSCODE;
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'civicpulse-test-'));
    created = createApp({
      dbPath: path.join(tmpDir, 'test.db'),
      uploadsDir: path.join(tmpDir, 'uploads'),
      disableRateLimit: true,
      seedDemo: true,
    });
    server = http.createServer(created.app);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    created.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    if (savedAdminPasscode !== undefined) process.env.ADMIN_PASSCODE = savedAdminPasscode;
    else delete process.env.ADMIN_PASSCODE;
  });

  it('reports clean bootstrap status with 8 sample pilot records and 0 live records', async () => {
    const res = await api<{
      hasAdmin: boolean;
      canClaimAdmin: boolean;
      counts: { live: number; demo: number };
    }>('/api/auth/bootstrap-status');
    assert.equal(res.status, 200);
    assert.equal(res.data.hasAdmin, false);
    assert.equal(res.data.canClaimAdmin, true);
    assert.equal(res.data.counts.live, 0);
    assert.equal(res.data.counts.demo, 8);
  });

  it('claims the first administrator atomically and locks subsequent claims with 409', async () => {
    const first = await api<{ token: string; user: { role: string } }>('/api/auth/claim-admin', {
      method: 'POST',
      body: {
        fullName: 'Priya Deshmukh',
        email: 'admin@pilot.example',
        password: 'AdminPassword#2026',
      },
    });
    assert.equal(first.status, 201);
    assert.equal(first.data.user.role, 'admin');
    adminToken = first.data.token;

    const second = await api('/api/auth/claim-admin', {
      method: 'POST',
      body: {
        fullName: 'Second Admin',
        email: 'admin2@pilot.example',
        password: 'AdminPassword#2026',
      },
    });
    assert.equal(second.status, 409);
  });

  it('registers citizens strictly with role=citizen and revokes tokens on logout', async () => {
    const reg1 = await api<{ token: string; user: { role: string; email: string } }>('/api/auth/register', {
      method: 'POST',
      body: {
        fullName: 'Rohan Patil',
        email: 'rohan@pilot.example',
        password: 'CitizenPassword1',
        phone: '+91 98765 00001',
        role: 'admin', // attempted privilege escalation must be ignored
      },
    });
    assert.equal(reg1.status, 201);
    assert.equal(reg1.data.user.role, 'citizen');

    const meBefore = await api('/api/auth/me', { token: reg1.data.token });
    assert.equal(meBefore.status, 200);

    const logout = await api('/api/auth/logout', { method: 'POST', token: reg1.data.token });
    assert.equal(logout.status, 200);

    const meAfter = await api('/api/auth/me', { token: reg1.data.token });
    assert.equal(meAfter.status, 401);

    // Sign back in
    const login = await api<{ token: string }>('/api/auth/login', {
      method: 'POST',
      body: { email: 'rohan@pilot.example', password: 'CitizenPassword1' },
    });
    assert.equal(login.status, 200);
    citizen1Token = login.data.token;

    const reg2 = await api<{ token: string }>('/api/auth/register', {
      method: 'POST',
      body: {
        fullName: 'Meera Joshi',
        email: 'meera@pilot.example',
        password: 'CitizenPassword2',
      },
    });
    assert.equal(reg2.status, 201);
    citizen2Token = reg2.data.token;
  });

  it('submits a complaint with a valid PNG and rejects spoofed SVG uploads', async () => {
    const badForm = new FormData();
    badForm.append(
      'payload',
      JSON.stringify({
        title: 'Spoofed upload attempt',
        description: 'Testing image validation against SVG masquerading as PNG.',
        category: 'pothole_road',
        latitude: 18.5305,
        longitude: 73.8565,
        address: 'Main Lane 1',
        wardZone: 'Zone A',
      }),
    );
    badForm.append(
      'images',
      new Blob(['<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'], {
        type: 'image/png',
      }),
      'evil.png',
    );
    const badRes = await api('/api/complaints', { method: 'POST', token: citizen1Token, formData: badForm });
    assert.equal(badRes.status, 400);

    const goodForm = new FormData();
    goodForm.append(
      'payload',
      JSON.stringify({
        title: 'Deep pothole outside Block B gate',
        description: 'Rainwater fills this deep crater along the main turn and forces two-wheelers onto the footpath.',
        category: 'pothole_road',
        severity: 'high',
        publicSafetyRisk: 'high',
        latitude: 18.530541,
        longitude: 73.856589,
        address: 'Block B Main Gate, 14 Inner Ring',
        wardZone: 'Zone A',
        locationContext: 'main_arterial',
        shareExactPublicly: false,
      }),
    );
    goodForm.append('images', new Blob([VALID_PNG], { type: 'image/png' }), 'pothole.png');

    const res = await api<{
      complaint: { id: string; refCode: string; images: Array<{ url: string }>; priorityScore: number };
    }>('/api/complaints', { method: 'POST', token: citizen1Token, formData: goodForm });
    assert.equal(res.status, 201);
    complaint1Id = res.data.complaint.id;
    complaint1Ref = res.data.complaint.refCode;
    assert.equal(res.data.complaint.images.length, 1);
    assert.ok(res.data.complaint.priorityScore >= 65);
  });

  it('protects citizen privacy and rounds coordinates when shareExactPublicly is false', async () => {
    const c2List = await api<{ complaints: unknown[] }>('/api/complaints', { token: citizen2Token });
    assert.equal(c2List.status, 200);
    assert.equal(c2List.data.complaints.length, 0);

    const c2Detail = await api(`/api/complaints/${complaint1Id}`, { token: citizen2Token });
    assert.equal(c2Detail.status, 403);

    const publicPins = await api<{
      pins: Array<{ refCode: string; latitude: number; longitude: number; isApproximate: boolean }>;
    }>('/api/complaints/public?scope=live');
    assert.equal(publicPins.status, 200);
    const pin = publicPins.data.pins.find((p) => p.refCode === complaint1Ref);
    assert.ok(pin);
    assert.equal(pin.isApproximate, true);
    assert.equal(pin.latitude, 18.531);
    assert.equal(pin.longitude, 73.857);

    const tracked = await api<{
      complaint: {
        reporter: unknown;
        location: { latitude: number | null; isApproximateOnly: boolean; address: string };
        statusHistory: Array<{ changedByName: string }>;
      };
    }>(`/api/complaints/track/${complaint1Ref}`);
    assert.equal(tracked.status, 200);
    assert.equal(tracked.data.complaint.reporter, null);
    assert.equal(tracked.data.complaint.location.latitude, null);
    assert.equal(tracked.data.complaint.location.isApproximateOnly, true);
    assert.equal(JSON.stringify(tracked.data).includes('rohan@pilot.example'), false);
    assert.equal(JSON.stringify(tracked.data).includes('Rohan Patil'), false);
    assert.equal(JSON.stringify(tracked.data).includes('98765'), false);
  });

  it('blocks citizens from privileged admin, analytics, assignment, and duplicate endpoints', async () => {
    const checks = await Promise.all([
      api('/api/admin/users', { token: citizen1Token }),
      api('/api/admin/audit-logs', { token: citizen1Token }),
      api('/api/analytics', { token: citizen1Token }),
      api(`/api/complaints/${complaint1Id}/assign`, {
        method: 'POST',
        token: citizen1Token,
        body: { departmentId: 'dept-roads' },
      }),
      api('/api/duplicates/merge', {
        method: 'POST',
        token: citizen1Token,
        body: { primaryComplaintId: 'demo-cmp-1', duplicateComplaintId: 'demo-cmp-2' },
      }),
    ]);
    for (const r of checks) {
      assert.equal(r.status, 403);
    }
  });

  it('supports admin department creation, officer provisioning, triage verification, and assignment', async () => {
    const deptRes = await api<{ department: { id: string } }>('/api/admin/departments', {
      method: 'POST',
      token: adminToken,
      body: {
        name: 'Rapid Road Patching Unit',
        code: 'RRPU',
        description: 'Quick-response asphalt patching team for priority hazards.',
        defaultCategories: ['pothole_road'],
        slaAckHours: 4,
        slaResolveHours: 24,
      },
    });
    assert.equal(deptRes.status, 201);
    customDeptId = deptRes.data.department.id;

    const officerRes = await api<{ user: { id: string } }>('/api/admin/users', {
      method: 'POST',
      token: adminToken,
      body: {
        fullName: 'Vikram Shinde',
        email: 'vikram@pilot.example',
        password: 'OfficerPassword1',
        role: 'field_officer',
        departmentId: customDeptId,
        zone: 'Zone A',
      },
    });
    assert.equal(officerRes.status, 201);
    officerId = officerRes.data.user.id;

    const officerLogin = await api<{ token: string }>('/api/auth/login', {
      method: 'POST',
      body: { email: 'vikram@pilot.example', password: 'OfficerPassword1' },
    });
    assert.equal(officerLogin.status, 200);
    officerToken = officerLogin.data.token;

    const triage = await api<{ complaint: { status: string; priorityVerifiedByAdmin: boolean } }>(
      `/api/complaints/${complaint1Id}/verify-triage`,
      {
        method: 'POST',
        token: adminToken,
        body: {
          category: 'pothole_road',
          severity: 'critical',
          publicSafetyRisk: 'high',
          note: 'Verified near main turn.',
        },
      },
    );
    assert.equal(triage.status, 200);
    assert.equal(triage.data.complaint.priorityVerifiedByAdmin, true);
    assert.equal(triage.data.complaint.status, 'under_review');

    const assign = await api<{ complaint: { status: string; assignedOfficerId: string } }>(
      `/api/complaints/${complaint1Id}/assign`,
      {
        method: 'POST',
        token: adminToken,
        body: {
          departmentId: customDeptId,
          officerId,
          notes: 'Internal note: bring cold-mix bags.',
        },
      },
    );
    assert.equal(assign.status, 200);
    assert.equal(assign.data.complaint.status, 'assigned');
    assert.equal(assign.data.complaint.assignedOfficerId, officerId);

    // Citizen notifications created and internal notes hidden from citizen
    const notifs = await api<{ notifications: unknown[]; unreadCount: number }>('/api/notifications', {
      token: citizen1Token,
    });
    assert.equal(notifs.status, 200);
    assert.ok(notifs.data.notifications.length >= 2);

    const citizenView = await api(`/api/complaints/${complaint1Id}`, { token: citizen1Token });
    assert.equal(JSON.stringify(citizenView.data).includes('cold-mix'), false);

    // Officer cannot see reporter name/email either
    const officerView = await api(`/api/complaints/${complaint1Id}`, { token: officerToken });
    assert.equal(officerView.status, 200);
    assert.equal(JSON.stringify(officerView.data).includes('rohan@pilot.example'), false);
    assert.equal(JSON.stringify(officerView.data).includes('Rohan Patil'), false);
  });

  it('enforces field officer permissions, state transitions, after-photo upload, and citizen feedback closure', async () => {
    // Officer cannot skip directly to verified_closed or rejected
    const forbiddenClose = await api(`/api/complaints/${complaint1Id}/status`, {
      method: 'PATCH',
      token: officerToken,
      body: { status: 'verified_closed', note: 'Self close attempt' },
    });
    assert.equal(forbiddenClose.status, 403);

    const forbiddenReject = await api(`/api/complaints/${complaint1Id}/status`, {
      method: 'PATCH',
      token: officerToken,
      body: { status: 'rejected', note: 'Reject attempt' },
    });
    assert.equal(forbiddenReject.status, 403);

    // Invalid jump: assigned -> verified_closed even as admin is 400
    const badJump = await api(`/api/complaints/${complaint1Id}/status`, {
      method: 'PATCH',
      token: adminToken,
      body: { status: 'verified_closed' },
    });
    assert.equal(badJump.status, 400);

    // Officer moves assigned -> in_progress -> pending_verification
    const inProg = await api(`/api/complaints/${complaint1Id}/status`, {
      method: 'PATCH',
      token: officerToken,
      body: { status: 'in_progress', note: 'Crew on site patching pothole.' },
    });
    assert.equal(inProg.status, 200);

    const afterForm = new FormData();
    afterForm.append('roleType', 'after');
    afterForm.append('caption', 'Compacted asphalt patch complete');
    afterForm.append('images', new Blob([VALID_PNG], { type: 'image/png' }), 'after.png');
    const uploadAfter = await api<{ complaint: { images: unknown[] } }>(
      `/api/complaints/${complaint1Id}/images`,
      { method: 'POST', token: officerToken, formData: afterForm },
    );
    assert.equal(uploadAfter.status, 201);
    assert.equal(uploadAfter.data.complaint.images.length, 2);

    const pending = await api(`/api/complaints/${complaint1Id}/status`, {
      method: 'PATCH',
      token: officerToken,
      body: { status: 'pending_verification', note: 'Ready for admin review.' },
    });
    assert.equal(pending.status, 200);

    // Admin resolves
    const resolved = await api(`/api/complaints/${complaint1Id}/status`, {
      method: 'PATCH',
      token: adminToken,
      body: { status: 'resolved', note: 'After photo verified.' },
    });
    assert.equal(resolved.status, 200);

    // Second citizen cannot submit feedback
    const wrongFb = await api(`/api/complaints/${complaint1Id}/feedback`, {
      method: 'POST',
      token: citizen2Token,
      body: { rating: 1, outcomeVerified: false },
    });
    assert.equal(wrongFb.status, 403);

    // Original citizen verifies -> verified_closed
    const fb = await api<{ complaint: { status: string } }>(`/api/complaints/${complaint1Id}/feedback`, {
      method: 'POST',
      token: citizen1Token,
      body: { rating: 5, outcomeVerified: true, comment: 'Smooth repair, thank you!' },
    });
    assert.equal(fb.status, 201);
    assert.equal(fb.data.complaint.status, 'verified_closed');

    // Duplicate feedback rejected with 409
    const fbAgain = await api(`/api/complaints/${complaint1Id}/feedback`, {
      method: 'POST',
      token: citizen1Token,
      body: { rating: 4, outcomeVerified: true },
    });
    assert.equal(fbAgain.status, 409);
  });

  it('merges nearby duplicate reports, blocks cross-scope demo/live merge, and updates analytics & CSV export', async () => {
    // Create a second nearby complaint with a formula-like title to test CSV neutralization
    const c2 = await api<{ complaint: { id: string } }>('/api/complaints', {
      method: 'POST',
      token: citizen2Token,
      body: {
        title: '=CMD("calc") nearby pothole gate B',
        description: 'Same crater right beside Block B main gate reported by another resident.',
        category: 'pothole_road',
        latitude: 18.5306,
        longitude: 73.8566,
        address: 'Block B Gate Corner',
        wardZone: 'Zone A',
      },
    });
    assert.equal(c2.status, 201);
    complaint2Id = c2.data.complaint.id;

    // Cross-scope merge (live into demo) must fail with 400
    const cross = await api('/api/duplicates/merge', {
      method: 'POST',
      token: adminToken,
      body: { primaryComplaintId: 'demo-cmp-1', duplicateComplaintId: complaint2Id },
    });
    assert.equal(cross.status, 400);

    // Merge live duplicate into primary
    const merge = await api<{ ok: boolean; primaryRefCode: string }>('/api/duplicates/merge', {
      method: 'POST',
      token: adminToken,
      body: { primaryComplaintId: complaint1Id, duplicateComplaintId: complaint2Id },
    });
    assert.equal(merge.status, 200);
    assert.equal(merge.data.primaryRefCode, complaint1Ref);

    const dupDetail = await api<{ complaint: { status: string; mergedIntoRefCode: string } }>(
      `/api/complaints/${complaint2Id}`,
      { token: adminToken },
    );
    assert.equal(dupDetail.data.complaint.status, 'duplicate_merged');
    assert.equal(dupDetail.data.complaint.mergedIntoRefCode, complaint1Ref);

    const primDetail = await api<{ complaint: { duplicateCount: number } }>(
      `/api/complaints/${complaint1Id}`,
      { token: adminToken },
    );
    assert.equal(primDetail.data.complaint.duplicateCount, 1);

    // Analytics strictly separates live (2) vs demo (8)
    const liveAnalytics = await api<{
      analytics: {
        counts: { total: number; verifiedClosed: number; duplicateMerged: number };
        pilotMetrics: { verifiedClosureRate: number | null; avgSatisfactionRating: number | null };
      };
    }>('/api/analytics?scope=live', { token: adminToken });
    assert.equal(liveAnalytics.status, 200);
    assert.equal(liveAnalytics.data.analytics.counts.total, 2);
    assert.equal(liveAnalytics.data.analytics.counts.verifiedClosed, 1);
    assert.equal(liveAnalytics.data.analytics.counts.duplicateMerged, 1);
    assert.equal(liveAnalytics.data.analytics.pilotMetrics.verifiedClosureRate, 100);
    assert.equal(liveAnalytics.data.analytics.pilotMetrics.avgSatisfactionRating, 5);

    const demoAnalytics = await api<{ analytics: { counts: { total: number } } }>(
      '/api/analytics?scope=demo',
      { token: adminToken },
    );
    assert.equal(demoAnalytics.data.analytics.counts.total, 8);

    // CSV export neutralizes leading '='
    const csvRes = await fetch(`${baseUrl}/api/analytics/export?scope=live&format=csv`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(csvRes.status, 200);
    const csvText = await csvRes.text();
    assert.equal(csvText.includes(`"'=CMD(""calc"") nearby pothole gate B"`), true);
  });

  it('clears sample pilot data without touching live records and records audit logs', async () => {
    const clear = await api<{ deleted: number }>('/api/admin/demo-data', {
      method: 'DELETE',
      token: adminToken,
    });
    assert.equal(clear.status, 200);
    assert.equal(clear.data.deleted, 8);

    const status = await api<{ counts: { live: number; demo: number } }>('/api/auth/bootstrap-status');
    assert.equal(status.data.counts.demo, 0);
    assert.equal(status.data.counts.live, 2);

    const logs = await api<{ logs: Array<{ action: string }> }>('/api/admin/audit-logs', {
      token: adminToken,
    });
    assert.equal(logs.status, 200);
    const actions = new Set(logs.data.logs.map((l) => l.action));
    assert.equal(actions.has('admin_claimed'), true);
    assert.equal(actions.has('complaint_created'), true);
    assert.equal(actions.has('complaint_assigned'), true);
    assert.equal(actions.has('duplicate_merged'), true);
    assert.equal(actions.has('demo_data_cleared'), true);
  });

  it('returns 503 cleanly from /api/ai/analyze when GEMINI_API_KEY is unset (no fake output)', async () => {
    const prevKey = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    try {
      const res = await api('/api/ai/analyze', {
        method: 'POST',
        token: citizen1Token,
        body: {
          title: 'Broken streetlamp',
          description: 'The lamp post near the gate has been completely dark for two nights.',
        },
      });
      assert.equal(res.status, 503);
    } finally {
      if (prevKey !== undefined) process.env.GEMINI_API_KEY = prevKey;
    }
  });
});
