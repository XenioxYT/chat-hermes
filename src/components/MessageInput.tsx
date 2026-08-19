import { useEffect, useRef, useState, type KeyboardEvent, type ClipboardEvent, type DragEvent } from "react"
import { FileUp, Loader2, SendHorizontal, Sparkles, X, Square } from "lucide-react"
import { AnimatePresence, motion } from "framer-motion"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { createAuroraRenderer } from "@/lib/aurora"
import { ModelPicker } from "./ModelPicker"
import ReasoningPicker, { type ReasoningLevel } from "./ReasoningPicker"

export interface ModelProvider {
  slug: string
  name: string
  is_current: boolean
  models: string[]
  total_models: number
}

interface MessageInputProps {
  value: string
  onChange: (value: string) => void
  onSend: (files?: File[]) => void
  loading: boolean
  isStreaming: boolean
  onStop: () => void
  currentModel?: string
  currentProvider?: string
  providers?: ModelProvider[]
  onModelChange?: (provider: string, model: string) => void
  modelChanging?: boolean
  modelLoading?: boolean
  modelsReady?: boolean
  currentReasoning?: ReasoningLevel
  onReasoningChange?: (level: ReasoningLevel) => void
  reasoningChanging?: boolean
}

export default function MessageInput({
  value,
  onChange,
  onSend,
  loading,
  isStreaming,
  onStop,
  currentModel = "",
  currentProvider = "",
  providers = [],
  onModelChange,
  modelChanging = false,
  modelLoading = false,
  modelsReady = true,
  currentReasoning = "medium",
  onReasoningChange,
  reasoningChanging = false,
}: MessageInputProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [files, setFiles] = useState<File[]>([])
  const [isDragging, setIsDragging] = useState(false)
  const dragCounterRef = useRef(0)
  const auroraRef = useRef<HTMLCanvasElement>(null)
  const auroraApiRef = useRef<ReturnType<typeof createAuroraRenderer> | null>(null)

  // Drag-and-drop file handling
  const handleDragOver = (e: DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
  }

  const handleDragEnter = (e: DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    dragCounterRef.current += 1
    if (e.dataTransfer.items && e.dataTransfer.items.length > 0) {
      setIsDragging(true)
    }
  }

  const handleDragLeave = (e: DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    dragCounterRef.current -= 1
    if (dragCounterRef.current <= 0) {
      dragCounterRef.current = 0
      setIsDragging(false)
    }
  }

  const handleDrop = (e: DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setIsDragging(false)
    dragCounterRef.current = 0

    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      setFiles((current) => [...current, ...Array.from(e.dataTransfer.files)])
    }
  }

  // Paste handler: capture pasted images from clipboard
  const handlePaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const clipboardItems = e.clipboardData.items
    if (!clipboardItems) return

    const imageFiles: File[] = []
    for (let i = 0; i < clipboardItems.length; i++) {
      const item = clipboardItems[i]
      if (item.type.startsWith("image/")) {
        const file = item.getAsFile()
        if (file) {
          // Give pasted images a meaningful name with timestamp
          const ext = file.name?.split(".").pop() || "png"
          const renamed = new File(
            [file],
            `pasted-image-${Date.now()}.${ext}`,
            { type: file.type },
          )
          imageFiles.push(renamed)
        }
      }
    }

    if (imageFiles.length > 0) {
      e.preventDefault() // prevent pasting raw image data into textarea
      setFiles((current) => [...current, ...imageFiles])
    }
  }

  // Auto-focus on mount
  useEffect(() => {
    textareaRef.current?.focus()
  }, [])

  // Auto-focus when loading completes (response finished)
  useEffect(() => {
    if (!loading) {
      textareaRef.current?.focus()
    }
  }, [loading])

  useEffect(() => {
    const el = textareaRef.current
    if (el) {
      el.style.height = "auto"
      el.style.height = Math.min(el.scrollHeight, 220) + "px"
    }
  }, [value])

  // Aurora border glow renderer (replaces the old snake ring)
  useEffect(() => {
    if (!auroraRef.current) return
    auroraApiRef.current = createAuroraRenderer(auroraRef.current)
    return () => {
      auroraApiRef.current?.destroy()
      auroraApiRef.current = null
    }
  }, [])

  // Rays must be visible whenever the stop button is. The stop button is
  // gated on `isStreaming`; gate the rays on the same flag (plus the brief
  // pre-first-token `loading` window) so the two can never drift apart.
  const showAurora = loading || isStreaming

  useEffect(() => {
    if (showAurora) auroraApiRef.current?.start()
    else auroraApiRef.current?.stop()
  }, [showAurora])

  const handleSend = () => {
    if (!canSend) return
    onSend(files)
    setFiles([])
  }

  const modelsBlocking = !modelsReady && !isStreaming
  const canSend = (value.trim().length > 0 || files.length > 0) && (!loading || isStreaming) && !modelsBlocking
  const canStop = isStreaming
  const hasTextOrFiles = value.trim().length > 0 || files.length > 0

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault()
      handleSend()
    }
  }


  const displayModel = currentModel
    ? (currentModel.includes("/") ? currentModel.split("/").pop()! : currentModel)
    : "No model"

  return (
    <div
      className={cn(
        "pointer-events-auto relative px-4 pb-5 pt-1",
        isDragging && "ring-2 ring-primary/50 ring-offset-2 ring-offset-background",
      )}
      onDragOver={handleDragOver}
      onDragEnter={handleDragEnter}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >

      {/* Drop zone overlay */}
      {isDragging && (
        <div className="absolute inset-0 z-20 flex items-center justify-center rounded-2xl bg-background/40 backdrop-blur-lg">
          <div className="flex flex-col items-center gap-2 text-sm text-primary">
            <FileUp className="size-8" />
            <span className="font-medium">Drop files here</span>
          </div>
        </div>
      )}
      <div className="mx-auto max-w-3xl relative">
        <div className={cn("snake-glow-wrap", showAurora && "active")}>
          <div className="aurora-glow" aria-hidden="true">
            <canvas ref={auroraRef} />
          </div>
          <div className={cn(
            "glass-input rounded-2xl px-3 py-2.5 shadow-2xl shadow-black/20 transition-all duration-300",
            "focus-within:glow-border",
          )}>
          {files.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-2 px-1">
              {files.map((file, index) => (
                <span
                  key={`${file.name}-${index}`}
                  className="inline-flex max-w-full items-center gap-2 rounded-lg border border-border/60 bg-muted/40 px-2 py-1 text-xs text-muted-foreground"
                >
                  <span className="truncate">{file.name}</span>
                  <button
                    type="button"
                    onClick={() => setFiles((current) => current.filter((_, i) => i !== index))}
                    className="text-muted-foreground hover:text-foreground"
                    aria-label={`Remove ${file.name}`}
                  >
                    <X className="size-3" />
                  </button>
                </span>
              ))}
            </div>
          )}
          <textarea
            ref={textareaRef}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={handleKeyDown}
            onPaste={handlePaste}
            placeholder={modelsBlocking ? "Loading model..." : "Write a message..."}
            disabled={(loading && !isStreaming) || modelsBlocking}
            rows={1}
            className="message-input-field max-h-48 min-h-10 w-full resize-none bg-transparent px-2 py-1.5 text-sm leading-6 text-foreground outline-none placeholder:text-muted-foreground/50 disabled:opacity-40"
          />

          <div className="mt-1.5 flex items-center justify-between gap-2 border-t border-border/40 pt-2">
            <div className="flex items-center gap-1">
              <input
                ref={fileInputRef}
                type="file"
                multiple
                className="hidden"
                onChange={(event) => {
                  setFiles((current) => [
                    ...current,
                    ...Array.from(event.target.files || []),
                  ])
                  event.target.value = ""
                }}
              />
              <Button
                variant="ghost"
                size="icon-sm"
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={loading}
                title="Attach files"
                className="text-muted-foreground/60 hover:text-foreground"
              >
                <FileUp className="size-4" />
              </Button>
              <span className="hidden items-center gap-1.5 px-2 text-[11px] text-muted-foreground/40 sm:flex">
                <Sparkles className="size-3 text-primary/60" />
                Shift + Enter for new line
              </span>
            </div>

            <div className="flex items-center gap-2">
              {/* Model picker */}
              <ModelPicker
                currentModel={currentModel}
                currentProvider={currentProvider}
                currentProviderLabel=""
                providers={providers}
                modelLoading={modelLoading}
                modelChanging={modelChanging}
                displayModel={displayModel}
                onModelChange={(provider, model) => onModelChange?.(provider, model)}
              />

              <ReasoningPicker
                currentLevel={currentReasoning}
                onReasoningChange={(level) => onReasoningChange?.(level)}
                changing={reasoningChanging}
                disabled={loading && !isStreaming}
              />

              <div className="flex items-center gap-1.5">
                <AnimatePresence mode="wait" initial={false}>
                  {isStreaming && hasTextOrFiles ? (
                    <motion.div
                      key="both"
                      initial={{ opacity: 0, scale: 0.9 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.9 }}
                      transition={{ duration: 0.12 }}
                      className="flex items-center gap-1.5"
                    >
                      <Button
                        onClick={handleSend}
                        disabled={!canSend}
                        size="icon-sm"
                        className="rounded-lg"
                        title="Send (steer)"
                      >
                        <SendHorizontal className="size-3.5" />
                      </Button>
                      <Button
                        onClick={onStop}
                        size="icon-sm"
                        className="rounded-lg bg-red-600 text-white hover:bg-red-700"
                        title="Stop"
                      >
                        <Square className="size-3.5 fill-current" />
                      </Button>
                    </motion.div>
                  ) : isStreaming ? (
                    <motion.div
                      key="stop"
                      initial={{ opacity: 0, scale: 0.8 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.8 }}
                      transition={{ duration: 0.12 }}
                    >
                      <Button
                        onClick={onStop}
                        size="icon-sm"
                        className="rounded-lg bg-red-600 text-white hover:bg-red-700"
                        title="Stop"
                      >
                        <Square className="size-3.5 fill-current" />
                      </Button>
                    </motion.div>
                  ) : (
                    <motion.div
                      key="send"
                      initial={{ opacity: 0, scale: 0.8 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.8 }}
                      transition={{ duration: 0.12 }}
                    >
                      <Button
                        onClick={handleSend}
                        disabled={!canSend}
                        size="icon-sm"
                        className="rounded-lg"
                        title="Send"
                      >
                        {loading ? (
                          <Loader2 className="size-3.5 animate-spin" />
                        ) : (
                          <SendHorizontal className="size-3.5" />
                        )}
                      </Button>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </div>
          </div>
        </div>
        </div>
      </div>
    </div>
  )
}
