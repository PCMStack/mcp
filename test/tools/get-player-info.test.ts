import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { withCdb, writeCdb } from "../../src/cdb";
import { registerGetPlayerInfo } from "../../src/tools/get-player-info";
import { databaseFixtures } from "../fixtures/database.fixture";
import { createMockMcpServer } from "../mocks/mock-mcp-server";
import type { MockMcpServer } from "../mocks/mock-mcp-server";

describe("getPlayerInfo", () => {
	let mcp: MockMcpServer;

	beforeEach(() => {
		mcp = createMockMcpServer();
		registerGetPlayerInfo(mcp.server);
	});

	it("registers the pcm_get_player_info tool", () => {
		expect(mcp.getTool("pcm_get_player_info")).toBeDefined();
		expect(mcp.registerTool).toHaveBeenCalledOnce();
	});

	// The official-release fixtures are databases, never played, so they
	// have no active human player (GAM_user.game_i_active = 1). The tool should
	// surface that as a graceful error rather than throwing.
	it.each(databaseFixtures)(
		"errors when there is no active player for %s",
		async (_, path) => {
			const result = await mcp.callTool("pcm_get_player_info", {
				databasePath: path,
			});

			expect(result.isError).toBe(true);
			// Match the message: a missing column is an error too, and must not
			// pass for the expected "never played" one.
			expect(result.content[0]).toEqual({
				type: "text",
				text: expect.stringMatching(/No active player/),
			});
		},
	);

	it.each(databaseFixtures)(
		"returns the active player and their team for %s",
		async (_, path) => {
			const outDir = await mkdtemp(join(tmpdir(), "pcm-player-"));
			try {
				const played = join(outDir, "played.cdb");
				await withCdb(
					path,
					async (db) => {
						db.run(
							`UPDATE GAM_user SET game_i_active = 1, game_sz_login = 'tester',
								fkIDteam_duplicate = (SELECT t.IDteam FROM DYN_team t
									JOIN STA_division d ON t.fkIDdivision = d.IDdivision
									JOIN STA_country c ON t.fkIDcountry = c.IDcountry
									ORDER BY t.IDteam LIMIT 1)
							WHERE IDuser = (SELECT MIN(IDuser) FROM GAM_user)`,
						);
						await writeCdb(db, played, path);
						return {};
					},
					{ queryOnly: false },
				);

				const result = await mcp.callTool("pcm_get_player_info", {
					databasePath: played,
				});

				expect(result.isError).toBeUndefined();
				expect(result.structuredContent).toMatchSnapshot();
			} finally {
				await rm(outDir, { recursive: true, force: true });
			}
		},
	);
});
