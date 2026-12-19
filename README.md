# Print File Checker

**Is my print file ready?** A free tool that checks a PDF for the problems that ruin print jobs, in seconds:

- **Size and bleed:** is the page the finished size plus the bleed the printer needs?
- **Safe zone:** are words or logos too close to the cut line?
- **Resolution:** are photos sharp enough (300 dpi) at their printed size?
- **Colour:** print colours (CMYK) or screen colours (RGB)?
- **Fonts:** are they included in the file?
- **Page count:** front and back in the right order?

It covers business cards, postcards, flyers, posters, signs, banners and more, and draws the cut line, bleed and safe area on a preview of every page.

**Private by design:** your file never leaves your computer. Everything runs in your browser, with no upload and no server.

## Use it

Open the page, pick what you're printing, and drop in your PDF.

## Run it yourself

It's a static site with no build step. Serve the folder with any web server, for example:

```
python -m http.server 8000
```

Then open http://localhost:8000.

## Made by

[Reliable Sources](https://reliable-sources.ca/), a print shop in Toronto. The same checker runs on our product pages. If you want a person to look at your file, email rs@reliable-sources.ca for a free check.

## Licence

Code: MIT (see `LICENSE`). PDF reading by [PDF.js](https://mozilla.github.io/pdf.js/), Apache 2.0 (see `assets/js/pdfjs/LICENSE.txt`).
