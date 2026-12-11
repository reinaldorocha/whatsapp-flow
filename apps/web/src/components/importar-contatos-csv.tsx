import { useMutation } from "@tanstack/react-query";
import { Button } from "@whatsapp-flow/ui/components/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "@whatsapp-flow/ui/components/dialog";
import {
	NativeSelect,
	NativeSelectOption,
} from "@whatsapp-flow/ui/components/native-select";
import { Upload } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { useTRPC } from "@/utils/trpc";

type Preview = {
	totalLinhas: number;
	validos: number;
	duplicadasNoArquivo: number;
	ignoradas: { linha: number; motivo: string }[];
};

type Report = {
	totalLinhas: number;
	importados: number;
	atualizados: number;
	duplicadasNoArquivo: number;
	ignorados: { linha: number; motivo: string }[];
	tagsAplicadas: number;
};

/**
 * Importação de contatos por CSV: escolher o arquivo (ou colar o conteúdo),
 * ver a prévia e importar para um dispositivo, com relatório final.
 * Formato: nome;telefone;email;tags (tags separadas por vírgula).
 */
export function ImportarContatosCsv({
	devices,
	onImported,
}: {
	devices: { id: string; name: string }[];
	onImported: () => void;
}) {
	const trpc = useTRPC();
	const [open, setOpen] = useState(false);
	const [csv, setCsv] = useState("");
	const [deviceId, setDeviceId] = useState("");
	const [fileName, setFileName] = useState("");
	const fileInputRef = useRef<HTMLInputElement>(null);
	const [preview, setPreview] = useState<Preview | null>(null);
	const [report, setReport] = useState<Report | null>(null);

	const previewMut = useMutation(
		trpc.contact.importCsvPreview.mutationOptions({
			onSuccess: (data) => setPreview(data),
			onError: (error) => toast.error(error.message),
		}),
	);
	const importMut = useMutation(
		trpc.contact.importCsv.mutationOptions({
			onSuccess: (data) => {
				setReport(data);
				toast.success(
					`Importação concluída: ${data.importados} novos, ${data.atualizados} atualizados`,
				);
				onImported();
			},
			onError: (error) => toast.error(error.message),
		}),
	);

	const selectedDeviceId = deviceId || devices[0]?.id || "";

	return (
		<Dialog
			open={open}
			onOpenChange={(next) => {
				setOpen(next);
				if (!next) {
					setPreview(null);
					setReport(null);
					setFileName("");
				}
			}}
		>
			<DialogTrigger
				render={
					<Button size="sm" variant="outline" className="h-7 gap-1.5 text-xs" />
				}
			>
				<Upload className="size-3.5" />
				Importar CSV
			</DialogTrigger>
			<DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
				<DialogHeader>
					<DialogTitle>Importar contatos por CSV</DialogTitle>
					<DialogDescription>
						Arquivo com cabeçalho nome;telefone;email;tags. O telefone pode vir
						formatado, com ou sem DDI 55. Contato que já existir (mesmo
						telefone) é atualizado, não duplicado, e as tags são somadas.
					</DialogDescription>
				</DialogHeader>
				<div className="flex flex-col gap-3">
					<div className="flex flex-col gap-1">
						<label className="font-medium text-xs" htmlFor="csv-device">
							Dispositivo
						</label>
						<NativeSelect
							id="csv-device"
							className="h-8 text-xs"
							value={selectedDeviceId}
							onChange={(event) => setDeviceId(event.target.value)}
						>
							{devices.length === 0 ? (
								<NativeSelectOption value="">
									Nenhum dispositivo
								</NativeSelectOption>
							) : null}
							{devices.map((device) => (
								<NativeSelectOption key={device.id} value={device.id}>
									{device.name}
								</NativeSelectOption>
							))}
						</NativeSelect>
					</div>
					<div className="flex flex-col gap-1">
						<label className="font-medium text-xs" htmlFor="csv-file">
							Arquivo CSV
						</label>
						<div className="flex items-center gap-2">
							<Button
								type="button"
								variant="outline"
								size="sm"
								className="h-8 text-xs"
								onClick={() => fileInputRef.current?.click()}
							>
								Escolher arquivo
							</Button>
							<span className="truncate text-muted-foreground text-xs">
								{fileName || "Nenhum arquivo escolhido"}
							</span>
							<input
								ref={fileInputRef}
								id="csv-file"
								type="file"
								accept=".csv,text/csv,text/plain"
								className="hidden"
								onChange={async (event) => {
									const file = event.target.files?.[0];
									event.target.value = "";
									if (!file) return;
									setFileName(file.name);
									setCsv(await file.text());
									setPreview(null);
									setReport(null);
								}}
							/>
						</div>
					</div>
					<div className="flex flex-col gap-1">
						<label className="font-medium text-xs" htmlFor="csv-text">
							Ou cole o conteúdo
						</label>
						<textarea
							id="csv-text"
							className="min-h-28 rounded-md border bg-transparent p-2 font-mono text-[11px]"
							placeholder={
								"nome;telefone;email;tags\nMaria;(86) 99999-0000;maria@email.com;vip, pix-pendente"
							}
							value={csv}
							onChange={(event) => {
								setCsv(event.target.value);
								setFileName("");
								setPreview(null);
								setReport(null);
							}}
						/>
					</div>

					{preview && !report ? (
						<div className="rounded-md border p-2 text-xs">
							<p>
								Prévia: {preview.validos} contato(s) válido(s) de{" "}
								{preview.totalLinhas} linha(s)
								{preview.duplicadasNoArquivo > 0
									? ` · ${preview.duplicadasNoArquivo} duplicada(s) no arquivo (mescladas)`
									: ""}
								{preview.ignoradas.length > 0
									? ` · ${preview.ignoradas.length} com problema`
									: ""}
							</p>
							{preview.ignoradas.slice(0, 10).map((row) => (
								<p key={row.linha} className="text-muted-foreground">
									Linha {row.linha}: {row.motivo}
								</p>
							))}
						</div>
					) : null}

					{report ? (
						<div className="rounded-md border p-2 text-xs">
							<p>
								Relatório: {report.importados} importado(s),{" "}
								{report.atualizados} atualizado(s), {report.tagsAplicadas}{" "}
								tag(s) aplicada(s)
								{report.duplicadasNoArquivo > 0
									? `, ${report.duplicadasNoArquivo} duplicada(s) no arquivo`
									: ""}
								, {report.ignorados.length} ignorado(s).
							</p>
							{report.ignorados.slice(0, 10).map((row, index) => (
								<p
									key={`${row.linha}-${index}`}
									className="text-muted-foreground"
								>
									Linha {row.linha}: {row.motivo}
								</p>
							))}
						</div>
					) : null}
				</div>
				<DialogFooter>
					<Button variant="outline" size="sm" onClick={() => setOpen(false)}>
						Fechar
					</Button>
					<Button
						variant="outline"
						size="sm"
						disabled={!csv.trim() || previewMut.isPending}
						onClick={() => previewMut.mutate({ csv })}
					>
						{previewMut.isPending ? "Analisando..." : "Ver prévia"}
					</Button>
					<Button
						size="sm"
						disabled={!csv.trim() || !selectedDeviceId || importMut.isPending}
						onClick={() =>
							importMut.mutate({ deviceId: selectedDeviceId, csv })
						}
					>
						{importMut.isPending ? "Importando..." : "Importar"}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
