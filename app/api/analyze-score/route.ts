import { NextRequest, NextResponse } from "next/server";
import { getAnthropicClient } from "@/lib/anthropic";

export const runtime = "nodejs";

const SYSTEM_PROMPT = `あなたは楽譜を読み取る音楽アシスタントです。
渡された楽譜画像から、左から右、上から下の順に音符を読み取り、再生可能なノート列をJSONで出力してください。

出力は次のJSON形式のみとし、説明文は含めないでください:
{
  "tempoBpm": 120,
  "notes": [
    { "pitch": "C4", "durationBeats": 1, "isRest": false }
  ]
}

ルール:
- pitch は科学的音名 (例: "C4", "F#5", "Bb3")。休符の場合は "isRest": true とし pitch は "C4" など適当な値で構いません。
- durationBeats は四分音符を 1 とした拍数 (例: 全音符=4, 付点四分音符=1.5, 八分音符=0.5)。
- 和音は分解せず、最も上または主旋律の音を1つ選んで構いません。
- 読み取れない場合は notes を空配列にしてください。
- JSON以外の文字列は一切出力しないでください。`;

export async function POST(request: NextRequest) {
  let apiKey: string;
  try {
    apiKey = requireApiKey();
  } catch {
    return NextResponse.json(
      { error: "この機能は現在利用できません" },
      { status: 500 }
    );
  }

  const formData = await request.formData();
  const file = formData.get("image");

  if (!(file instanceof File)) {
    return NextResponse.json({ error: "画像が送信されていません" }, { status: 400 });
  }

  const arrayBuffer = await file.arrayBuffer();
  const base64 = Buffer.from(arrayBuffer).toString("base64");
  const mediaType = file.type || "image/png";

  try {
    const client = getAnthropicClient();
    const response = await client.messages.create({
      model: "claude-sonnet-4-5",
      max_tokens: 4096,
      system: SYSTEM_PROMPT,
      messages: [
        {
          role: "user",
          content: [
            {
              type: "image",
              source: {
                type: "base64",
                media_type: mediaType as "image/png" | "image/jpeg" | "image/webp" | "image/gif",
                data: base64,
              },
            },
            {
              type: "text",
              text: "この楽譜の音符を読み取り、指定されたJSON形式で出力してください。",
            },
          ],
        },
      ],
    });

    const textBlock = response.content.find((block) => block.type === "text");
    if (!textBlock || textBlock.type !== "text") {
      return NextResponse.json({ error: "AIからの応答を解析できませんでした" }, { status: 502 });
    }

    const parsed = parseScoreJson(textBlock.text);
    if (!parsed) {
      return NextResponse.json({ error: "AIの応答をJSONとして解析できませんでした" }, { status: 502 });
    }

    return NextResponse.json(parsed);
  } catch (err) {
    console.error("analyze-score error", err);
    return NextResponse.json({ error: "AI解析中にエラーが発生しました" }, { status: 500 });
  }

  function requireApiKey(): string {
    const key = process.env.ANTHROPIC_API_KEY;
    if (!key) throw new Error("missing key");
    return key;
  }
}

type ScoreNote = { pitch: string; durationBeats: number; isRest: boolean };
type ScoreResult = { tempoBpm: number; notes: ScoreNote[] };

function parseScoreJson(text: string): ScoreResult | null {
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) return null;
  try {
    const data = JSON.parse(match[0]);
    if (!Array.isArray(data.notes)) return null;
    const notes: ScoreNote[] = data.notes
      .filter((n: unknown) => typeof n === "object" && n !== null)
      .map((n: { pitch?: unknown; durationBeats?: unknown; isRest?: unknown }) => ({
        pitch: typeof n.pitch === "string" ? n.pitch : "C4",
        durationBeats: typeof n.durationBeats === "number" && n.durationBeats > 0 ? n.durationBeats : 1,
        isRest: Boolean(n.isRest),
      }));
    const tempoBpm = typeof data.tempoBpm === "number" && data.tempoBpm > 0 ? data.tempoBpm : 120;
    return { tempoBpm, notes };
  } catch {
    return null;
  }
}
