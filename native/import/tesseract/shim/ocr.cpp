// One recognition with Tesseract's C++ API: pixels in; lines and their words
// out through callbacks. Fields as tesseract.js reports them.

#include <memory>

#include <leptonica/allheaders.h>
#include <tesseract/baseapi.h>
#include <tesseract/ocrclass.h>
#include <tesseract/resultiterator.h>

extern "C" {

struct PrayerBox {
  int x0, y0, x1, y1;
};

struct PrayerSink {
  void *context;
  void (*line)(void *context, const char *text, PrayerBox box, PrayerBox baseline, float row_height,
               float confidence);
  void (*word)(void *context, const char *text, PrayerBox box, float confidence);
  void (*progress)(void *context, int percent);
};

// 0 done, 1 the language data does not load, 2 recognition failed.
int prayer_ocr(const char *data_path, const char *languages, const unsigned char *pixels, int width,
               int height, int bytes_per_pixel, const PrayerSink *sink) {
  // Built without image libraries, Leptonica would report that on stderr.
  setMsgSeverity(L_SEVERITY_NONE);
  tesseract::TessBaseAPI api;
  if (api.Init(data_path, languages, tesseract::OEM_LSTM_ONLY) != 0) {
    return 1;
  }
  api.SetImage(pixels, width, height, bytes_per_pixel, width * bytes_per_pixel);

  tesseract::ETEXT_DESC monitor;
  monitor.cancel_this = const_cast<PrayerSink *>(sink);
  monitor.progress_callback2 = [](tesseract::ETEXT_DESC *m, int, int, int, int) {
    const PrayerSink *s = static_cast<const PrayerSink *>(m->cancel_this);
    s->progress(s->context, m->progress);
    return true;
  };
  if (api.Recognize(&monitor) != 0) {
    return 2;
  }

  std::unique_ptr<tesseract::ResultIterator> line(api.GetIterator());
  if (!line) {
    return 0;
  }
  do {
    if (line->Empty(tesseract::RIL_TEXTLINE)) {
      continue;
    }
    std::unique_ptr<char[]> text(line->GetUTF8Text(tesseract::RIL_TEXTLINE));
    if (!text) {
      continue;
    }
    PrayerBox box{0, 0, 0, 0};
    line->BoundingBox(tesseract::RIL_TEXTLINE, &box.x0, &box.y0, &box.x1, &box.y1);
    PrayerBox base = box;
    line->Baseline(tesseract::RIL_TEXTLINE, &base.x0, &base.y0, &base.x1, &base.y1);
    float row_height = 0, descenders = 0, ascenders = 0;
    line->RowAttributes(&row_height, &descenders, &ascenders);
    sink->line(sink->context, text.get(), box, base, row_height,
               line->Confidence(tesseract::RIL_TEXTLINE));

    tesseract::ResultIterator word(*line);
    do {
      std::unique_ptr<char[]> value(word.GetUTF8Text(tesseract::RIL_WORD));
      PrayerBox at{0, 0, 0, 0};
      if (value && word.BoundingBox(tesseract::RIL_WORD, &at.x0, &at.y0, &at.x1, &at.y1)) {
        sink->word(sink->context, value.get(), at, word.Confidence(tesseract::RIL_WORD));
      }
    } while (!word.IsAtFinalElement(tesseract::RIL_TEXTLINE, tesseract::RIL_WORD) &&
             word.Next(tesseract::RIL_WORD));
  } while (line->Next(tesseract::RIL_TEXTLINE));
  return 0;
}

}  // extern "C"
