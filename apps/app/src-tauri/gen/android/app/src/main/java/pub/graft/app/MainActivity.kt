package pub.graft.app

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.util.Base64
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import org.json.JSONObject

class MainActivity : TauriActivity() {
  private var webView: WebView? = null
  private var pendingShareIntent: Intent? = null

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)

    // Check if launched via share intent
    if (intent?.action == Intent.ACTION_SEND || intent?.action == Intent.ACTION_SEND_MULTIPLE) {
      pendingShareIntent = intent
    }
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    if (intent.action == Intent.ACTION_SEND || intent.action == Intent.ACTION_SEND_MULTIPLE) {
      if (webView != null) {
        handleShareIntent(intent)
      } else {
        pendingShareIntent = intent
      }
    }
  }

  // Called by Tauri when the WebView is ready
  override fun onWebViewCreate(webView: WebView) {
    this.webView = webView

    // Process any queued share intent
    pendingShareIntent?.let { intent ->
      pendingShareIntent = null
      // Delay slightly to ensure JS is loaded
      webView.postDelayed({ handleShareIntent(intent) }, 500)
    }
  }

  private fun handleShareIntent(intent: Intent) {
    when (intent.action) {
      Intent.ACTION_SEND -> handleSingleShare(intent)
      Intent.ACTION_SEND_MULTIPLE -> handleMultipleShare(intent)
    }
  }

  private fun handleSingleShare(intent: Intent) {
    val json = JSONObject()

    // Extract text content (URL or text from any app)
    val text = intent.getStringExtra(Intent.EXTRA_TEXT)
    if (text != null) {
      json.put("text", text)
    }

    // Extract binary stream (image, video, PDF, etc.)
    val streamUri = intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM)
    if (streamUri != null) {
      try {
        val mimeType = intent.type ?: contentResolver.getType(streamUri) ?: "application/octet-stream"
        json.put("mimeType", mimeType)

        // Try to get filename
        val fileName = getFileName(streamUri)
        if (fileName != null) {
          json.put("fileName", fileName)
        }

        // Read the stream as base64
        val base64 = readUriToBase64(streamUri)
        if (base64 != null) {
          json.put("base64", base64)
        }
      } catch (e: Exception) {
        android.util.Log.e("Graft", "Failed to read shared stream", e)
      }
    }

    // Only emit if we got something
    if (json.length() > 0) {
      emitShareEvent(json)
    }
  }

  private fun handleMultipleShare(intent: Intent) {
    val uris = intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM)
    if (uris == null || uris.isEmpty()) return

    // Process first item only for now (multi-share can be added later)
    val uri = uris[0]
    val json = JSONObject()

    try {
      val mimeType = intent.type ?: contentResolver.getType(uri) ?: "application/octet-stream"
      json.put("mimeType", mimeType)

      val fileName = getFileName(uri)
      if (fileName != null) {
        json.put("fileName", fileName)
      }

      val base64 = readUriToBase64(uri)
      if (base64 != null) {
        json.put("base64", base64)
      }
    } catch (e: Exception) {
      android.util.Log.e("Graft", "Failed to read shared stream", e)
    }

    // Also grab text if present
    val text = intent.getStringExtra(Intent.EXTRA_TEXT)
    if (text != null) {
      json.put("text", text)
    }

    if (json.length() > 0) {
      emitShareEvent(json)
    }
  }

  private fun readUriToBase64(uri: Uri): String? {
    return try {
      val inputStream = contentResolver.openInputStream(uri) ?: return null
      val bytes = inputStream.readBytes()
      inputStream.close()
      Base64.encodeToString(bytes, Base64.NO_WRAP)
    } catch (e: Exception) {
      android.util.Log.e("Graft", "Failed to read URI: $uri", e)
      null
    }
  }

  private fun getFileName(uri: Uri): String? {
    // Try content resolver query
    try {
      val cursor = contentResolver.query(uri, null, null, null, null)
      cursor?.use {
        if (it.moveToFirst()) {
          val nameIndex = it.getColumnIndex(android.provider.OpenableColumns.DISPLAY_NAME)
          if (nameIndex >= 0) {
            return it.getString(nameIndex)
          }
        }
      }
    } catch (_: Exception) {}

    // Fallback: extract from URI path
    return uri.lastPathSegment
  }

  private fun emitShareEvent(json: JSONObject) {
    val escaped = json.toString().replace("\\", "\\\\").replace("'", "\\'")
    val js = """
      if (window.__GRAFT_SHARE_RECEIVED__) {
        window.__GRAFT_SHARE_RECEIVED__('$escaped');
      } else {
        window.__GRAFT_PENDING_SHARE__ = JSON.parse('$escaped');
      }
    """.trimIndent()

    webView?.evaluateJavascript(js, null)
  }
}
