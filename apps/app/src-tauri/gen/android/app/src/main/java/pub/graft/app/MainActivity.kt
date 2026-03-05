package pub.graft.app

import android.content.Intent
import android.database.Cursor
import android.net.Uri
import android.os.Bundle
import android.provider.MediaStore
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream

class MainActivity : TauriActivity() {
  private var webView: WebView? = null
  private var pendingShareIntent: Intent? = null

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)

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

  override fun onWebViewCreate(webView: WebView) {
    this.webView = webView

    pendingShareIntent?.let { intent ->
      pendingShareIntent = null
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

    val text = intent.getStringExtra(Intent.EXTRA_TEXT)
    if (text != null) {
      json.put("text", text)
    }

    val streamUri = intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM)
    if (streamUri != null) {
      try {
        val mimeType = intent.type ?: contentResolver.getType(streamUri) ?: "application/octet-stream"
        json.put("mimeType", mimeType)

        val fileName = getFileName(streamUri)
        if (fileName != null) {
          json.put("fileName", fileName)
        }

        val size = getFileSize(streamUri)
        if (size > 0) {
          json.put("size", size)
        }

        // Resolve to a real filesystem path — no copying, no base64
        val filePath = resolveToFilePath(streamUri)
        if (filePath != null) {
          json.put("filePath", filePath)
        } else {
          // Last resort: temp content:// URI that can't be resolved to a path.
          // Stream-copy to app cache with 8KB buffer (never loads whole file).
          val cachedPath = streamCopyToCache(streamUri, fileName ?: "shared_file")
          if (cachedPath != null) {
            json.put("filePath", cachedPath)
          }
        }
      } catch (e: Exception) {
        android.util.Log.e("Graft", "Failed to process shared stream", e)
      }
    }

    if (json.length() > 0) {
      emitShareEvent(json)
    }
  }

  private fun handleMultipleShare(intent: Intent) {
    val uris = intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM)
    if (uris == null || uris.isEmpty()) return

    val uri = uris[0]
    val json = JSONObject()

    try {
      val mimeType = intent.type ?: contentResolver.getType(uri) ?: "application/octet-stream"
      json.put("mimeType", mimeType)

      val fileName = getFileName(uri)
      if (fileName != null) {
        json.put("fileName", fileName)
      }

      val size = getFileSize(uri)
      if (size > 0) {
        json.put("size", size)
      }

      val filePath = resolveToFilePath(uri)
      if (filePath != null) {
        json.put("filePath", filePath)
      } else {
        val cachedPath = streamCopyToCache(uri, fileName ?: "shared_file")
        if (cachedPath != null) {
          json.put("filePath", cachedPath)
        }
      }
    } catch (e: Exception) {
      android.util.Log.e("Graft", "Failed to process shared stream", e)
    }

    val text = intent.getStringExtra(Intent.EXTRA_TEXT)
    if (text != null) {
      json.put("text", text)
    }

    if (json.length() > 0) {
      emitShareEvent(json)
    }
  }

  /**
   * Resolve a content:// URI to a real filesystem path.
   * Returns null if the file can't be resolved (temp URI from another app).
   */
  private fun resolveToFilePath(uri: Uri): String? {
    // file:// URI — path is right there
    if (uri.scheme == "file") {
      val path = uri.path
      if (path != null && File(path).exists()) return path
    }

    // content://media/ URI — query MediaStore for _data column (real path)
    if (uri.scheme == "content" && uri.authority?.contains("media") == true) {
      try {
        val projection = arrayOf(MediaStore.MediaColumns.DATA)
        val cursor: Cursor? = contentResolver.query(uri, projection, null, null, null)
        cursor?.use {
          if (it.moveToFirst()) {
            val dataIndex = it.getColumnIndex(MediaStore.MediaColumns.DATA)
            if (dataIndex >= 0) {
              val path = it.getString(dataIndex)
              if (path != null && File(path).exists()) {
                return path
              }
            }
          }
        }
      } catch (_: Exception) {}
    }

    // content:// with a file path we can check
    if (uri.scheme == "content") {
      try {
        val projection = arrayOf(MediaStore.MediaColumns.DATA)
        val cursor: Cursor? = contentResolver.query(uri, projection, null, null, null)
        cursor?.use {
          if (it.moveToFirst()) {
            val dataIndex = it.getColumnIndex(MediaStore.MediaColumns.DATA)
            if (dataIndex >= 0) {
              val path = it.getString(dataIndex)
              if (path != null && File(path).exists()) {
                return path
              }
            }
          }
        }
      } catch (_: Exception) {}
    }

    return null
  }

  /**
   * Stream-copy a content:// URI to app cache dir using 8KB buffer.
   * Only used as fallback when we can't resolve a real filesystem path.
   * Never loads the whole file into memory.
   */
  private fun streamCopyToCache(uri: Uri, name: String): String? {
    return try {
      val inputStream = contentResolver.openInputStream(uri) ?: return null
      val cacheDir = File(cacheDir, "shared")
      cacheDir.mkdirs()
      val outFile = File(cacheDir, "${System.currentTimeMillis()}_$name")
      val outputStream = FileOutputStream(outFile)

      val buffer = ByteArray(8192)
      var bytesRead: Int
      while (inputStream.read(buffer).also { bytesRead = it } != -1) {
        outputStream.write(buffer, 0, bytesRead)
      }

      outputStream.flush()
      outputStream.close()
      inputStream.close()

      outFile.absolutePath
    } catch (e: Exception) {
      android.util.Log.e("Graft", "Failed to stream-copy URI to cache: $uri", e)
      null
    }
  }

  private fun getFileName(uri: Uri): String? {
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

    return uri.lastPathSegment
  }

  private fun getFileSize(uri: Uri): Long {
    try {
      val cursor = contentResolver.query(uri, null, null, null, null)
      cursor?.use {
        if (it.moveToFirst()) {
          val sizeIndex = it.getColumnIndex(android.provider.OpenableColumns.SIZE)
          if (sizeIndex >= 0) {
            return it.getLong(sizeIndex)
          }
        }
      }
    } catch (_: Exception) {}
    return 0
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
