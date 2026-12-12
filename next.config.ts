import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  // Memória da compilação (servidores com 2 GB, como no Pterodactyl):
  typescript: {
    // os tipos são conferidos antes, em `npm run build` (`next typegen && tsc --noEmit`), sozinhos: dentro do
    // `next build` o tsc roda com a memória da compilação ainda ocupada e o pico passa de 1,5 GB
    ignoreBuildErrors: true,
  },
  experimental: {
    // um processo para gerar as páginas: sem isso o Next abre um por núcleo menos um, e dentro de um container o Node
    // vê todos os núcleos da máquina (com 16, são 15 processos de ~130 MB)
    cpus: 1,
  },
};

export default nextConfig;
