import { useState } from "react";
import { apiPost } from "../../../../lib/apiClient";

interface ProviderConfigDialogProps {
  onConfigured: () => void;
  onClose: () => void;
}

export default function ProviderConfigDialog({ onConfigured, onClose }: ProviderConfigDialogProps) {
  const [apiKey, setApiKey] = useState("");
  const [apiHost, setApiHost] = useState("https://api.deepseek.com");
  const [modelId, setModelId] = useState("deepseek-chat");
  const [displayName, setDisplayName] = useState("DeepSeek");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  const handleSave = async () => {
    if (!apiKey.trim()) {
      setError("请输入 API Key");
      return;
    }
    if (!apiHost.trim()) {
      setError("请输入 API 地址");
      return;
    }
    if (!modelId.trim()) {
      setError("请输入模型 ID");
      return;
    }

    setSaving(true);
    setError(null);

    try {
      const res: any = await apiPost("/provider/activate", {
        api_key: apiKey.trim(),
        api_host: apiHost.trim().replace(/\/+$/, ""),
        model_id: modelId.trim(),
        name: displayName.trim() || modelId.trim(),
        display_name: displayName.trim() || modelId.trim(),
      });

      if (res && res.code === 200) {
        setSuccess(true);
        setTimeout(() => onConfigured(), 800);
      } else {
        setError((res as any)?.message || "配置失败");
      }
    } catch (err: any) {
      setError(err.message || "连接后端失败，请确认后端服务已启动");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/30 backdrop-blur-sm">
      <div className="bg-white rounded-2xl shadow-2xl border border-black/10 w-[420px] max-w-[90vw] overflow-hidden">
        {/* 标题 */}
        <div className="px-6 py-4 border-b border-black/5">
          <h2 className="text-base font-semibold text-neutral-800">配置 AI 模型</h2>
          <p className="text-xs text-neutral-500 mt-1">
            配置完成后，AI 将用于文档章节生成和内容分析
          </p>
        </div>

        {success ? (
          <div className="px-6 py-8 text-center">
            <div className="w-12 h-12 rounded-full bg-green-100 flex items-center justify-center mx-auto mb-3">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="text-green-600">
                <polyline points="20 6 9 17 4 12" />
              </svg>
            </div>
            <p className="text-sm font-medium text-neutral-700">配置成功！</p>
            <p className="text-xs text-neutral-500 mt-1">AI 模型已就绪，即将跳转...</p>
          </div>
        ) : (
          <div className="px-6 py-4 space-y-3">
            {/* API Host */}
            <div>
              <label className="block text-xs font-medium text-neutral-600 mb-1">API 地址</label>
              <input value={apiHost} onChange={e => setApiHost(e.target.value)}
                placeholder="https://api.deepseek.com"
                className="w-full h-8 px-3 rounded-lg bg-black/5 text-xs text-neutral-700 outline-none border border-black/10 focus:border-blue-500/50 transition" />
            </div>

            {/* Model ID */}
            <div>
              <label className="block text-xs font-medium text-neutral-600 mb-1">模型 ID</label>
              <input value={modelId} onChange={e => setModelId(e.target.value)}
                placeholder="deepseek-chat"
                className="w-full h-8 px-3 rounded-lg bg-black/5 text-xs text-neutral-700 outline-none border border-black/10 focus:border-blue-500/50 transition" />
            </div>

            {/* API Key */}
            <div>
              <label className="block text-xs font-medium text-neutral-600 mb-1">API Key</label>
              <input value={apiKey} onChange={e => setApiKey(e.target.value)}
                type="password" placeholder="sk-..."
                className="w-full h-8 px-3 rounded-lg bg-black/5 text-xs text-neutral-700 outline-none border border-black/10 focus:border-blue-500/50 transition" />
            </div>

            {/* Display Name */}
            <div>
              <label className="block text-xs font-medium text-neutral-600 mb-1">显示名称（可选）</label>
              <input value={displayName} onChange={e => setDisplayName(e.target.value)}
                placeholder="DeepSeek"
                className="w-full h-8 px-3 rounded-lg bg-black/5 text-xs text-neutral-700 outline-none border border-black/10 focus:border-blue-500/50 transition" />
            </div>

            {/* 支持的模型提示 */}
            <div className="bg-blue-50 rounded-lg px-3 py-2 text-[11px] text-blue-700 leading-relaxed">
              支持所有兼容 OpenAI API 格式的服务，例如：
              <br />DeepSeek (<code className="bg-blue-100 px-1 rounded">api.deepseek.com</code>)、
              OpenAI (<code className="bg-blue-100 px-1 rounded">api.openai.com</code>)、
              通义千问等
            </div>

            {error && (
              <div className="bg-red-50 rounded-lg px-3 py-2 text-xs text-red-600">{error}</div>
            )}

            <div className="flex gap-2 pt-1">
              <button onClick={onClose}
                className="flex-1 h-9 rounded-xl bg-black/5 text-xs font-medium text-neutral-600 hover:bg-black/10 transition">
                取消
              </button>
              <button onClick={handleSave} disabled={saving}
                className="flex-1 h-9 rounded-xl bg-blue-600 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50 transition">
                {saving ? "配置中..." : "确认配置"}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}