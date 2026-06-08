"use client";

import { useRef, useState } from "react";
import { renderImageToA4Canvas } from "@/lib/a4";
import ScorePlayer, { ScoreResult } from "@/components/ScorePlayer";

export default function Home() {
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [canvas, setCanvas] = useState<HTMLCanvasElement | null>(null);
  const [score, setScore] = useState<ScoreResult | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const fileRef = useRef<File | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  async function loadFile(file: File) {
    if (!file.type.startsWith("image/")) {
      setError("画像ファイルを選択してください");
      return;
    }

    setError(null);
    setScore(null);
    fileRef.current = file;
    setFileName(file.name);

    try {
      const a4Canvas = await renderImageToA4Canvas(file);
      setCanvas(a4Canvas);
      setPreviewUrl(a4Canvas.toDataURL("image/png"));
    } catch (err) {
      console.error(err);
      setError("画像の変換に失敗しました");
    }
  }

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    await loadFile(file);
  }

  function handleDrop(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) loadFile(file);
  }

  function handleDragOver(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setIsDragging(true);
  }

  function handleDragLeave(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setIsDragging(false);
  }

  function handleSavePng() {
    if (!canvas) return;
    const link = document.createElement("a");
    link.download = "score-a4.png";
    link.href = canvas.toDataURL("image/png");
    link.click();
  }

  async function handleSavePdf() {
    if (!canvas) return;
    const { jsPDF } = await import("jspdf");
    const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
    const dataUrl = canvas.toDataURL("image/png");
    pdf.addImage(dataUrl, "PNG", 0, 0, 210, 297);
    pdf.save("score-a4.pdf");
  }

  function handlePrint() {
    if (!previewUrl) return;
    const win = window.open("", "_blank");
    if (!win) return;
    win.document.write(`
      <html>
        <head><title>印刷</title></head>
        <body style="margin:0">
          <img src="${previewUrl}" style="width:100%" onload="window.print(); window.close();" />
        </body>
      </html>
    `);
    win.document.close();
  }

  async function handleAnalyze() {
    const file = fileRef.current;
    if (!file) return;

    setIsAnalyzing(true);
    setError(null);
    setScore(null);

    try {
      const formData = new FormData();
      formData.append("image", file);

      const res = await fetch("/api/analyze-score", {
        method: "POST",
        body: formData,
      });

      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "解析に失敗しました");
        return;
      }
      setScore(data as ScoreResult);
    } catch (err) {
      console.error(err);
      setError("解析中にエラーが発生しました");
    } finally {
      setIsAnalyzing(false);
    }
  }

  return (
    <div className="min-h-screen bg-zinc-50 px-4 py-6 sm:px-8 sm:py-10">
      <main className="mx-auto flex max-w-2xl flex-col gap-6 sm:gap-8">
        <header className="flex flex-col gap-2">
          <h1 className="text-xl font-bold text-zinc-900 sm:text-2xl">楽譜スキャナー & プレイヤー</h1>
          <p className="text-sm text-zinc-600">
            楽譜の画像をアップロードするとA4縦サイズに変換して保存・印刷でき、AIで音符を読み取ってピアノ音源で再生できます。
          </p>
        </header>

        <section className="flex flex-col gap-3 rounded-xl border border-zinc-200 bg-white p-4 sm:p-5">
          <label className="font-medium text-zinc-800">1. 楽譜画像をアップロード</label>
          <div
            onClick={() => inputRef.current?.click()}
            onDrop={handleDrop}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            className={`flex cursor-pointer flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed px-4 py-10 text-center transition-colors sm:py-14 ${
              isDragging
                ? "border-zinc-900 bg-zinc-100"
                : "border-zinc-300 bg-zinc-50 hover:border-zinc-400 hover:bg-zinc-100"
            }`}
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={1.5}
              className="h-10 w-10 text-zinc-400"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M3 16.5v2.25A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75V16.5M16.5 7.5 12 3m0 0L7.5 7.5M12 3v13.5"
              />
            </svg>
            <div className="flex flex-col gap-1">
              <p className="text-sm font-medium text-zinc-700">
                ここに画像をドラッグ&ドロップ、またはタップして選択
              </p>
              <p className="text-xs text-zinc-500">JPEG・PNGなどの画像ファイルに対応しています</p>
            </div>
            <span className="rounded-full bg-zinc-900 px-5 py-2 text-sm font-medium text-white">
              ファイルを選択
            </span>
            {fileName && (
              <p className="max-w-full truncate text-xs text-zinc-600">選択中: {fileName}</p>
            )}
          </div>
          <input
            ref={inputRef}
            type="file"
            accept="image/*"
            onChange={handleFileChange}
            className="hidden"
          />
        </section>

        {previewUrl && (
          <section className="flex flex-col gap-4 rounded-xl border border-zinc-200 bg-white p-4 sm:p-5">
            <h2 className="font-medium text-zinc-800">2. A4縦プレビュー</h2>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={previewUrl}
              alt="A4変換後の楽譜プレビュー"
              className="mx-auto w-full max-w-sm border border-zinc-200 shadow-sm"
            />
            <div className="flex flex-wrap gap-3">
              <button
                onClick={handleSavePng}
                className="flex-1 rounded-full border border-zinc-300 px-5 py-2.5 text-sm font-medium hover:bg-zinc-100 sm:flex-none"
              >
                PNGで保存
              </button>
              <button
                onClick={handleSavePdf}
                className="flex-1 rounded-full border border-zinc-300 px-5 py-2.5 text-sm font-medium hover:bg-zinc-100 sm:flex-none"
              >
                PDFで保存
              </button>
              <button
                onClick={handlePrint}
                className="flex-1 rounded-full border border-zinc-300 px-5 py-2.5 text-sm font-medium hover:bg-zinc-100 sm:flex-none"
              >
                印刷する
              </button>
            </div>
          </section>
        )}

        {previewUrl && (
          <section className="flex flex-col gap-4 rounded-xl border border-zinc-200 bg-white p-4 sm:p-5">
            <h2 className="font-medium text-zinc-800">3. AIで音符を読み取って再生</h2>
            <button
              onClick={handleAnalyze}
              disabled={isAnalyzing}
              className="w-full rounded-full bg-zinc-900 px-6 py-3 text-sm font-medium text-white disabled:opacity-40 sm:w-auto"
            >
              {isAnalyzing ? "解析中..." : "AIで読み取る"}
            </button>

            {score && <ScorePlayer score={score} />}
          </section>
        )}

        {error && (
          <p className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>
        )}
      </main>
    </div>
  );
}
