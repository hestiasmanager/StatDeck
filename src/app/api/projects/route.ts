import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/get-user";
import { db } from "@/lib/db/client";
import { projects } from "@/lib/db/schema";
import { eq, desc } from "drizzle-orm";
import type { DeckAST, OutputFormat } from "@/lib/schemas/deck-schema";
import { z } from "zod";

const SaveProjectSchema = z.object({
  id: z.string().optional(),
  title: z.string().min(1).max(200),
  format: z.enum(["infographic", "carousel", "presentation"]).default("carousel"),
  templateId: z.string().default("clean-bento"),
  brandKitId: z.string().uuid().optional().nullable(),
  ast: z.record(z.unknown()),
  dataSourceUrl: z.string().optional().nullable(),
  inputSourceType: z.string().optional().nullable(),
});

export async function GET() {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const userProjects = await db
      .select()
      .from(projects)
      .where(eq(projects.workspaceId, user.workspaceId))
      .orderBy(desc(projects.updatedAt));

    return NextResponse.json({ projects: userProjects });
  } catch (err) {
    console.error("GET /api/projects error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to fetch projects from database" },
      { status: 503 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json();
    const parsed = SaveProjectSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.message }, { status: 400 });
    }

    const { id, title, format, templateId, brandKitId, ast, dataSourceUrl, inputSourceType } = parsed.data;

    if (id) {
      // Update existing project
      const [updated] = await db
        .update(projects)
        .set({
          title,
          format: format as OutputFormat,
          templateId,
          brandKitId: brandKitId || null,
          ast: ast as unknown as DeckAST,
          dataSourceUrl: dataSourceUrl || null,
          updatedAt: new Date(),
        })
        .where(eq(projects.id, id))
        .returning();

      if (updated) {
        return NextResponse.json({ success: true, project: updated });
      }
      return NextResponse.json({ error: "Project not found or not updated." }, { status: 404 });
    }

    // Create new project
    const [newProject] = await db
      .insert(projects)
      .values({
        workspaceId: user.workspaceId,
        title,
        format: format as OutputFormat,
        templateId,
        brandKitId: brandKitId || null,
        ast: ast as unknown as DeckAST,
        dataSourceUrl: dataSourceUrl || null,
        inputSourceType: (inputSourceType as any) || "preset",
      })
      .returning();

    return NextResponse.json({ success: true, project: newProject });
  } catch (err) {
    console.error("POST /api/projects error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save project to database" },
      { status: 503 }
    );
  }
}
